// wa-gateway: jembatan WhatsApp (Baileys) ↔ Worker asisten-ai.
// Hanya membalas pesan yang masuk (tidak ada broadcast). Grup, status, dan saluran diabaikan.
// Tidak butuh port terbuka atau domain: semua koneksi keluar (ke WhatsApp dan ke Worker).
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  getContentType,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  useMultiFileAuthState,
} from "baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import { BoundedSet, Batcher, RateLimiter, contactOf, isIgnoredChat, jidUser, readContent, typingDelay } from "./lib.mjs";

// ------------------------------------------------------------------ Pengaturan (.env)
if (existsSync(".env")) process.loadEnvFile(".env");
const env = (name, fallback) => process.env[name]?.trim() || fallback;
const num = (name, fallback) => Number(env(name, "")) || fallback;

const CONFIG = {
  workerUrl: env("WORKER_URL", "").replace(/\/+$/, ""),
  key: env("WA_GATEWAY_KEY", ""),
  pairingNumber: env("PAIRING_NUMBER", "").replace(/\D/g, ""),
  authDir: resolve(env("AUTH_DIR", "./auth")),
  batchWaitMs: num("BATCH_WAIT_MS", 7000),
  batchMaxWaitMs: num("BATCH_MAX_WAIT_MS", 25000),
  typingMinMs: num("TYPING_MIN_MS", 2000),
  typingMaxMs: num("TYPING_MAX_MS", 6000),
  maxRepliesPerMinute: num("MAX_REPLIES_PER_MINUTE", 8),
  maxRepliesPerContactPerMinute: num("MAX_REPLIES_PER_CONTACT_PER_MINUTE", 3),
  maxMessageAgeMin: num("MAX_MESSAGE_AGE_MIN", 30),
  readReceipts: env("READ_RECEIPTS", "true") !== "false",
  logLevel: env("LOG_LEVEL", "info"),
};
const VERSION = "1.0.0";

if (!CONFIG.workerUrl || !CONFIG.key) {
  console.error("❌ Isi WORKER_URL dan WA_GATEWAY_KEY di file .env dulu (contoh: .env.example).");
  process.exit(1);
}

const log = pino({ level: CONFIG.logLevel });
// Log Baileys sangat ramai; cukup peringatan ke atas.
const baileysLog = log.child({ mod: "baileys" }, { level: "warn" });

// ------------------------------------------------------------------ Keadaan
let sock = null;
const status = { state: "connecting", me: null, pairingCode: null, qr: null };
let reconnectDelay = 2000;
let pairingRequested = false;
let stopping = false;
const sentIds = new BoundedSet(2000); // id pesan yang dikirim bot sendiri
const limiter = new RateLimiter({
  perMinute: CONFIG.maxRepliesPerMinute,
  perContactPerMinute: CONFIG.maxRepliesPerContactPerMinute,
});
const batcher = new Batcher({
  waitMs: CONFIG.batchWaitMs,
  maxWaitMs: CONFIG.batchMaxWaitMs,
  onFlush: (key, items, meta) => answer(key, items, meta).catch((err) => log.error({ err: String(err), key }, "Gagal membalas")),
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ Worker
async function callWorker(path, body, { timeoutMs = 20_000, retries = 0 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${CONFIG.workerUrl}/api/wa/gateway/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wa-key": CONFIG.key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) throw Object.assign(new Error("Kunci WA_GATEWAY_KEY ditolak Worker"), { fatal: true });
      if (!res.ok) throw new Error(`Worker ${res.status}: ${data.error ?? "galat"}`);
      return data;
    } catch (err) {
      if (err.fatal || attempt >= retries) throw err;
      await sleep(3000 * (attempt + 1));
    }
  }
}

async function heartbeat() {
  try {
    // String QR sengaja tidak dikirim: siapa pun yang memindainya bisa menautkan nomor ini.
    const { qr, ...safe } = status;
    await callWorker("heartbeat", { ...safe, qrShown: !!qr, version: VERSION });
  } catch (err) {
    log.warn({ err: String(err) }, "Detak ke Worker gagal");
  }
}

// ------------------------------------------------------------------ Membalas pelanggan
async function answer(key, items, meta) {
  if (!sock || status.state !== "open") {
    log.warn({ key }, "WhatsApp belum tersambung, gelombang pesan dilewati");
    return;
  }
  const { replyJid, phone, name, keys } = meta;

  // Tampilkan "mengetik…" hanya kalau Worker tidak langsung menjawab (mis. kontak sedang dipegang admin).
  let typing = false;
  const typingTimer = setTimeout(() => {
    typing = true;
    sock?.sendPresenceUpdate("composing", replyJid).catch(() => {});
  }, 1500);
  const keepTyping = setInterval(() => {
    if (typing) sock?.sendPresenceUpdate("composing", replyJid).catch(() => {});
  }, 8000);

  let result;
  try {
    result = await callWorker(
      "incoming",
      { jid: key, phone, name, messages: items },
      { timeoutMs: 180_000, retries: 2 },
    );
  } finally {
    clearTimeout(typingTimer);
    clearInterval(keepTyping);
  }

  if (!result?.reply) {
    if (typing) await sock.sendPresenceUpdate("paused", replyJid).catch(() => {});
    log.info({ key, note: result?.note }, "Tidak dibalas");
    return;
  }

  // Centang biru hanya kalau bot memang membalas. Kontak yang dipegang admin tetap "belum dibaca"
  // di HP admin, jadi pesan barunya tidak terlewat.
  if (CONFIG.readReceipts) await sock.readMessages(keys).catch(() => {});
  // Jeda manusiawi + batas laju, sambil tetap terlihat mengetik.
  await sock.sendPresenceUpdate("composing", replyJid).catch(() => {});
  await sleep(typingDelay(result.reply, CONFIG.typingMinMs, CONFIG.typingMaxMs));
  await limiter.acquire(key);
  const messageId = generateMessageIDV2(sock.user?.id);
  sentIds.add(messageId);
  await sock.sendMessage(replyJid, { text: result.reply }, { messageId });
  await sock.sendPresenceUpdate("paused", replyJid).catch(() => {});
  log.info({ key, handoff: !!result.handoff }, "Balasan terkirim");
}

// ------------------------------------------------------------------ Pesan masuk
function handleMessage(msg, upsertType) {
  const k = msg.key ?? {};
  const remoteJid = k.remoteJid;
  if (isIgnoredChat(remoteJid)) return;
  if (!k.fromMe && upsertType !== "notify") return; // "append" untuk orang lain = riwayat lama

  const content = normalizeMessageContent(msg.message);
  const parsed = readContent(content, getContentType(content));
  if (!parsed) return;

  const ts = msg.messageTimestamp;
  const sentAt = typeof ts === "object" && ts?.toNumber ? ts.toNumber() : Number(ts ?? 0); // bisa berupa Long
  const ageMin = (Date.now() / 1000 - sentAt) / 60;
  if (ageMin > CONFIG.maxMessageAgeMin) return; // pesan lama setelah offline: jangan dibalas telat

  const contact = contactOf(k);
  if (!contact.id) return;
  const ownUsers = [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(jidUser);
  if (ownUsers.includes(jidUser(remoteJid))) return; // chat ke diri sendiri

  if (k.fromMe) {
    if (sentIds.has(k.id)) return; // balasan bot sendiri
    // Admin membalas dari HP dengan nomor bot: batalkan antrean & beri tahu Worker supaya bot diam.
    batcher.drop(contact.id);
    callWorker("admin-reply", { jid: contact.id, phone: contact.phone, id: k.id, kind: parsed.kind, text: parsed.text }, { retries: 2 })
      .then(() => log.info({ key: contact.id }, "Admin membalas dari HP, bot diam untuk kontak ini"))
      .catch((err) => log.warn({ err: String(err) }, "Gagal melapor balasan admin"));
    return;
  }

  batcher.add(contact.id, { id: k.id, kind: parsed.kind, text: parsed.text }, {
    replyJid: remoteJid,
    phone: contact.phone,
    name: msg.pushName || null,
    keys: [...(batcher.pending.get(contact.id)?.meta?.keys ?? []), k],
  });
}

// ------------------------------------------------------------------ Koneksi WhatsApp
async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(CONFIG.authDir);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  sock = makeWASocket({
    version,
    logger: baileysLog,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLog) },
    browser: Browsers.ubuntu("Chrome"),
    markOnlineOnConnect: false, // supaya notifikasi tetap muncul di HP admin
    syncFullHistory: false,
    shouldIgnoreJid: (jid) => isIgnoredChat(jid),
    getMessage: async () => undefined,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (u) => {
    const { connection, lastDisconnect, qr } = u;

    if (qr && !state.creds.registered) {
      if (CONFIG.pairingNumber) {
        if (!pairingRequested) {
          pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(CONFIG.pairingNumber);
            status.pairingCode = code;
            status.state = "pairing";
            console.log(`\n🔑 Kode pairing: ${code}\n   HP: WhatsApp → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon saja → masukkan kode ini.\n`);
          } catch (err) {
            pairingRequested = false;
            log.error({ err: String(err) }, "Gagal meminta kode pairing");
          }
        }
      } else {
        status.qr = qr;
        status.state = "pairing";
        console.log("\n📷 Scan QR ini dari HP: WhatsApp → Perangkat tertaut → Tautkan perangkat\n");
        qrcode.generate(qr, { small: true });
      }
      heartbeat();
    }

    if (connection === "open") {
      Object.assign(status, { state: "open", me: jidUser(sock.user?.id) || null, pairingCode: null, qr: null });
      reconnectDelay = 2000;
      pairingRequested = false;
      log.info({ me: status.me }, "✅ WhatsApp tersambung");
      heartbeat();
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      status.state = "close";
      if (stopping) return;
      if (code === DisconnectReason.loggedOut) {
        // Perangkat dihapus dari HP: sesi lama tidak bisa dipakai lagi, mulai pairing baru.
        log.error("Sesi WhatsApp keluar (logged out). Menghapus sesi lama dan memulai pairing ulang…");
        status.state = "logged_out";
        await heartbeat();
        rmSync(CONFIG.authDir, { recursive: true, force: true });
        pairingRequested = false;
        setTimeout(connect, 5000);
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        log.error("Sesi ini dibuka di gateway lain. Gateway berhenti menyambung; jalankan ulang setelah yang lain dimatikan.");
        status.state = "replaced";
        await heartbeat();
        return;
      }
      log.warn({ code, retryInMs: reconnectDelay }, "Koneksi WhatsApp putus, menyambung ulang");
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
    }
  });

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    for (const m of messages) {
      try {
        handleMessage(m, type);
      } catch (err) {
        log.error({ err: String(err) }, "Gagal memproses pesan masuk");
      }
    }
  });
}

// ------------------------------------------------------------------ Mulai
async function main() {
  console.log(`wa-gateway ${VERSION} → ${CONFIG.workerUrl}`);
  // Cek kunci ke Worker lebih dulu supaya salah konfigurasi langsung kelihatan.
  try {
    await callWorker("heartbeat", { state: "connecting", version: VERSION });
  } catch (err) {
    console.error(`❌ Tidak bisa menghubungi Worker: ${err.message}`);
    if (err.fatal) process.exit(1);
  }
  await connect();
  setInterval(heartbeat, 30_000);
}

async function shutdown(signal) {
  stopping = true;
  log.info({ signal }, "Berhenti");
  status.state = "stopped";
  await heartbeat();
  sock?.end(undefined);
  process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// Bagian murni wa-gateway (tanpa koneksi WhatsApp), supaya bisa dites:
// membaca isi pesan, menentukan kontak, menggabung pesan beruntun, dan membatasi laju balasan.

/** Jenis pesan yang dikirim ke Worker. */
const KIND_BY_TYPE = {
  conversation: "text",
  extendedTextMessage: "text",
  buttonsResponseMessage: "text",
  listResponseMessage: "text",
  templateButtonReplyMessage: "text",
  interactiveResponseMessage: "text",
  imageMessage: "image",
  audioMessage: "audio",
  videoMessage: "video",
  ptvMessage: "video",
  documentMessage: "document",
  documentWithCaptionMessage: "document",
  stickerMessage: "sticker",
  contactMessage: "other",
  contactsArrayMessage: "other",
  locationMessage: "other",
  liveLocationMessage: "other",
};

/** Pesan teknis yang bukan tulisan pelanggan: abaikan. */
const IGNORED_TYPES = new Set([
  "protocolMessage",
  "reactionMessage",
  "senderKeyDistributionMessage",
  "messageContextInfo",
  "pollUpdateMessage",
  "keepInChatMessage",
  "pinInChatMessage",
  "encReactionMessage",
  "editedMessage",
]);

/**
 * Ambil jenis & teks dari isi pesan Baileys (sudah dinormalisasi: tanpa pembungkus ephemeral/viewOnce).
 * `type` = hasil getContentType. Mengembalikan null untuk pesan teknis yang harus diabaikan.
 */
export function readContent(content, type) {
  if (!content || !type || IGNORED_TYPES.has(type)) return null;
  const kind = KIND_BY_TYPE[type] ?? "other";
  const m = content[type] ?? {};
  let text = "";
  if (type === "conversation") text = content.conversation ?? "";
  else if (type === "extendedTextMessage") text = m.text ?? "";
  else if (type === "buttonsResponseMessage") text = m.selectedDisplayText ?? "";
  else if (type === "listResponseMessage") text = m.title ?? m.singleSelectReply?.selectedRowId ?? "";
  else if (type === "templateButtonReplyMessage") text = m.selectedDisplayText ?? "";
  else if (type === "interactiveResponseMessage") text = m.body?.text ?? "";
  else if (type === "documentWithCaptionMessage") text = m.message?.documentMessage?.caption ?? "";
  else if (type === "documentMessage") text = m.caption ?? m.fileName ?? "";
  else if (type === "contactMessage") text = `[kontak] ${m.displayName ?? ""}`.trim();
  else if (type === "contactsArrayMessage") text = "[beberapa kontak]";
  else if (type === "locationMessage" || type === "liveLocationMessage") text = `[lokasi] ${m.name ?? m.address ?? ""}`.trim();
  else text = m.caption ?? "";
  return { kind, text: String(text) };
}

/** Bagian pengguna dari JID: "628123@s.whatsapp.net" → "628123" (tanpa :device). */
export function jidUser(jid) {
  if (!jid) return "";
  return String(jid).split("@")[0].split(":")[0];
}

export const isPnJid = (jid) => typeof jid === "string" && jid.endsWith("@s.whatsapp.net");

/** Chat yang tidak dilayani: grup, status, siaran, saluran. */
export function isIgnoredChat(jid) {
  if (!jid) return true;
  return /@(g\.us|broadcast|newsletter)$/.test(jid) || jid === "status@broadcast";
}

/**
 * Kunci kontak yang stabil + nomor HP. Baileys v7 bisa memberi alamat LID (…@lid) dengan nomor asli
 * di `remoteJidAlt`; pakai alamat nomor (…@s.whatsapp.net) kalau ada supaya satu orang = satu kontak.
 */
export function contactOf(key) {
  const candidates = [key?.remoteJid, key?.remoteJidAlt];
  const pn = candidates.find(isPnJid) ?? null;
  return { id: pn ?? key?.remoteJid ?? "", phone: pn ? jidUser(pn) : null };
}

/** Bilangan acak bulat di antara min..max (inklusif). */
export function randomBetween(min, max) {
  return Math.round(min + Math.random() * Math.max(0, max - min));
}

/** Lama "mengetik" sebelum balasan dikirim: makin panjang balasan makin lama, dibatasi min..max. */
export function typingDelay(text, min, max) {
  const byLength = min + String(text).length * 35;
  const jitter = randomBetween(-400, 400);
  return Math.min(max, Math.max(min, byLength + jitter));
}

/**
 * Penggabung pesan beruntun per kontak. Tiap pesan baru menunda kiriman `waitMs` lagi, tapi tidak
 * lebih dari `maxWaitMs` sejak pesan pertama. `onFlush(key, batch)` dipanggil berurutan per kontak:
 * gelombang berikutnya menunggu gelombang sebelumnya selesai dibalas.
 */
export class Batcher {
  constructor({ waitMs, maxWaitMs, onFlush, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { waitMs, maxWaitMs, onFlush, now, setTimer, clearTimer });
    this.pending = new Map(); // key → { items, meta, firstAt, timer }
    this.busy = new Set();
  }

  add(key, item, meta) {
    let p = this.pending.get(key);
    if (!p) {
      p = { items: [], meta, firstAt: this.now(), timer: null };
      this.pending.set(key, p);
    }
    p.items.push(item);
    p.meta = { ...p.meta, ...meta };
    if (p.timer) this.clearTimer(p.timer);
    const wait = Math.max(0, Math.min(this.waitMs, p.firstAt + this.maxWaitMs - this.now()));
    p.timer = this.setTimer(() => this.fire(key), wait);
  }

  /** Buang antrean kontak (mis. admin sudah membalas dari HP). */
  drop(key) {
    const p = this.pending.get(key);
    if (p?.timer) this.clearTimer(p.timer);
    this.pending.delete(key);
  }

  size() {
    return this.pending.size;
  }

  async fire(key) {
    if (this.busy.has(key)) return; // dipanggil lagi setelah gelombang sebelumnya selesai
    const p = this.pending.get(key);
    if (!p) return;
    this.pending.delete(key);
    this.busy.add(key);
    try {
      await this.onFlush(key, p.items, p.meta);
    } finally {
      this.busy.delete(key);
      const next = this.pending.get(key);
      // Pesan yang masuk selama menunggu jawaban: kirim begitu jedanya habis.
      if (next) {
        if (next.timer) this.clearTimer(next.timer);
        const wait = Math.max(0, Math.min(this.waitMs, next.firstAt + this.maxWaitMs - this.now()));
        next.timer = this.setTimer(() => this.fire(key), wait);
      }
    }
  }
}

/**
 * Pembatas laju balasan: maksimal `perMinute` balasan total dan `perContactPerMinute` per kontak
 * dalam jendela 60 dtk. `wait(key)` = berapa ms harus menunggu sebelum boleh membalas.
 */
export class RateLimiter {
  constructor({ perMinute, perContactPerMinute, now = () => Date.now() }) {
    Object.assign(this, { perMinute, perContactPerMinute, now });
    this.all = [];
    this.byKey = new Map();
  }

  prune(list) {
    const cutoff = this.now() - 60_000;
    while (list.length && list[0] <= cutoff) list.shift();
  }

  wait(key) {
    this.prune(this.all);
    const mine = this.byKey.get(key) ?? [];
    this.prune(mine);
    let ms = 0;
    if (this.all.length >= this.perMinute) ms = Math.max(ms, this.all[0] + 60_000 - this.now());
    if (mine.length >= this.perContactPerMinute) ms = Math.max(ms, mine[0] + 60_000 - this.now());
    return ms;
  }

  record(key) {
    const t = this.now();
    this.all.push(t);
    const mine = this.byKey.get(key) ?? [];
    mine.push(t);
    this.byKey.set(key, mine);
  }

  /** Tunggu sampai boleh membalas, lalu catat. */
  async acquire(key, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    for (let ms = this.wait(key); ms > 0; ms = this.wait(key)) await sleep(ms + 50);
    this.record(key);
  }
}

/** Himpunan berbatas: menyimpan id pesan yang dikirim bot (untuk membedakan dengan balasan admin dari HP). */
export class BoundedSet {
  constructor(limit = 1000) {
    this.limit = limit;
    this.set = new Set();
  }
  add(v) {
    this.set.add(v);
    if (this.set.size > this.limit) this.set.delete(this.set.values().next().value);
  }
  has(v) {
    return this.set.has(v);
  }
}

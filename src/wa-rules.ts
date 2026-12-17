// Aturan murni WhatsApp CS (tanpa I/O), supaya mudah dites: kapan dioper ke admin manusia,
// dan membersihkan jawaban model sebelum dikirim ke pelanggan.

export type WaKind = "text" | "image" | "audio" | "video" | "document" | "sticker" | "other";

export interface IncomingPart {
  kind: WaKind;
  text: string;
}

/** Tanda dari model bahwa percakapan harus dioper ke admin: `[OPER_ADMIN: alasan]`. */
export const HANDOFF_TAG = "OPER_ADMIN";

// Pelanggan minta bicara dengan orang. "Halo admin" / "min" saja TIDAK dihitung (itu sapaan biasa).
const HUMAN_REQUEST =
  /\b(minta|mau|pengen|pingin|ingin|tolong)\s+(bicara|ngomong|chat|telp|telpon|telepon|dilayani|dibantu)\s+(dengan|sama|ke|oleh)\s+(admin|cs|orang|owner|pemilik|manusia)|\b(sambungkan|hubungkan|panggil|panggilkan|oper)\s+(ke\s+)?(admin|cs|orang|owner|pemilik|manusia)|\borang\s+asli\b|\bbukan\s+(sama\s+)?bot\b|\bjangan\s+bot\b|\bminta\s+(admin|cs|owner)\b/i;

// Komplain, masalah pesanan, atau ancaman: butuh manusia.
const COMPLAINT =
  /\b(komplain|komplen|complain|kecewa|nyesel|menyesal|rusak|pecah|bocor|cacat|penyok|kadaluarsa|kedaluwarsa|expired|salah\s+kirim|kurang\s+(barang|item|isi)|belum\s+(sampai|nyampe|datang|diterima|dikirim)|(tidak|gak|ga|nggak|ngga)\s+(sampai|nyampe|datang)|refund|retur|return|uang\s+(saya\s+)?kembali|balikin\s+uang|penipu|nipu|ditipu|tipu|lapor(kan)?|ylki|polisi|alergi|gatal|efek\s+samping)\b/i;

// Pelanggan bilang sudah bayar / kirim bukti: admin yang mengecek mutasi.
const PAYMENT =
  /\b(sudah|udah|udh|dah|sdh|barusan|baru\s+saja)\s+(transfer|tf|trf|bayar|dibayar|lunas)|\bbukti\s+(transfer|tf|trf|bayar|pembayaran)\b/i;

const MEDIA_LABEL: Partial<Record<WaKind, string>> = {
  image: "gambar",
  audio: "voice note",
  video: "video",
  document: "dokumen",
};

/**
 * Cek apakah pesan-pesan pelanggan (satu gelombang) harus langsung dioper ke admin tanpa bertanya ke AI.
 * Mengembalikan alasan singkat, atau null kalau bot boleh menjawab.
 */
export function detectHandoff(parts: IncomingPart[]): string | null {
  const text = parts.map((p) => p.text).join("\n");
  if (PAYMENT.test(text)) return "Pelanggan bilang sudah transfer / kirim bukti bayar";
  // Fase 1 belum bisa membaca gambar/suara; gambar paling sering bukti transfer atau foto produk.
  const media = parts.find((p) => MEDIA_LABEL[p.kind]);
  if (media) return `Pelanggan mengirim ${MEDIA_LABEL[media.kind]} (belum bisa dibaca bot)`;
  if (COMPLAINT.test(text)) return "Pelanggan komplain / ada masalah pesanan";
  if (HUMAN_REQUEST.test(text)) return "Pelanggan minta dilayani admin";
  return null;
}

/** Ambil alasan dari tanda `[OPER_ADMIN: …]` di jawaban model, kalau ada. */
export function parseHandoffTag(reply: string): string | null {
  const m = reply.match(/\[\s*OPER_ADMIN\s*:?\s*([^\]]*)\]/i);
  if (!m) return null;
  return m[1].trim() || "Bot tidak bisa menjawab dari basis pengetahuan";
}

/**
 * Bersihkan jawaban model untuk WhatsApp: buang tag berpikir & tanda oper, ubah markdown ke format WA
 * (*tebal* satu bintang), buang heading/tabel, batasi panjang.
 */
export function cleanReply(raw: string, maxLen = 1200): string {
  let s = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\[\s*OPER_ADMIN[^\]]*\]/gi, "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*\|.*\|\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Model kadang menulis label peran di awal ("CS: …", "Admin: …").
  s = s.replace(/^(cs|admin|bot|asisten|jawaban)\s*:\s*/i, "");
  if (s.length > maxLen) {
    const cut = s.lastIndexOf("\n", maxLen);
    s = s.slice(0, cut > maxLen / 2 ? cut : maxLen).trim();
  }
  return s;
}

/** Ringkas isi satu pesan untuk riwayat/pratinjau: media tanpa teks diberi label. */
export function describePart(p: IncomingPart): string {
  const t = p.text.trim();
  if (p.kind === "text") return t;
  const label = MEDIA_LABEL[p.kind] ?? (p.kind === "sticker" ? "stiker" : "pesan");
  return t ? `[${label}] ${t}` : `[${label}]`;
}


import test from "node:test";
import assert from "node:assert/strict";
import { cleanReply, describePart, detectHandoff, parseHandoffTag } from "../src/wa-rules.ts";

const t = (text) => [{ kind: "text", text }];

test("sapaan biasa ke admin tidak dioper", () => {
  for (const s of ["Halo admin", "min, ready?", "kak harga erojan berapa", "cara order gimana", "admin ganteng"]) {
    assert.equal(detectHandoff(t(s)), null, s);
  }
});

test("minta bicara dengan orang dioper", () => {
  for (const s of ["mau bicara sama admin dong", "tolong sambungkan ke CS", "saya mau orang asli", "jangan bot ya", "minta admin"]) {
    assert.match(detectHandoff(t(s)) ?? "", /admin/, s);
  }
});

test("komplain dioper", () => {
  for (const s of ["barangnya rusak", "paket belum sampai kak", "saya kecewa", "minta refund", "dasar penipu", "salah kirim nih"]) {
    assert.match(detectHandoff(t(s)) ?? "", /komplain/, s);
  }
});

test("bukti bayar & media dioper", () => {
  assert.match(detectHandoff(t("sudah transfer ya kak")) ?? "", /transfer/);
  assert.match(detectHandoff(t("ini bukti tf nya")) ?? "", /transfer/);
  assert.match(detectHandoff([{ kind: "image", text: "" }]) ?? "", /gambar/);
  assert.match(detectHandoff([{ kind: "audio", text: "" }]) ?? "", /voice note/);
  assert.equal(detectHandoff([{ kind: "sticker", text: "" }]), null);
});

test("tanda OPER_ADMIN dibaca & dibuang dari balasan", () => {
  const raw = "Untuk stok warna merah aku cek ke admin dulu ya kak 🙏\n[OPER_ADMIN: stok tidak tertulis]";
  assert.equal(parseHandoffTag(raw), "stok tidak tertulis");
  assert.equal(cleanReply(raw), "Untuk stok warna merah aku cek ke admin dulu ya kak 🙏");
  assert.equal(parseHandoffTag("[OPER_ADMIN]"), "Bot tidak bisa menjawab dari basis pengetahuan");
  assert.equal(parseHandoffTag("Harganya 99rb kak"), null);
});

test("markdown diubah ke format WhatsApp", () => {
  assert.equal(cleanReply("<think>hmm</think>CS: **Promo** hari ini\n\n\n\n## Judul\nok"), "*Promo* hari ini\n\nJudul\nok");
});

test("balasan panjang dipotong", () => {
  assert.ok(cleanReply("a".repeat(5000), 1200).length <= 1200);
});

test("label media di riwayat", () => {
  assert.equal(describePart({ kind: "image", text: "" }), "[gambar]");
  assert.equal(describePart({ kind: "image", text: "yang ini" }), "[gambar] yang ini");
  assert.equal(describePart({ kind: "text", text: " halo " }), "halo");
});

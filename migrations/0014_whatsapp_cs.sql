-- WhatsApp CS: pelanggan chat ke nomor toko (lewat wa-gateway Baileys di VPS), dijawab otak CS (Hermes).
-- Bot hanya membalas pesan masuk; tidak ada broadcast.

-- Satu baris per pelanggan (nomor WA).
CREATE TABLE IF NOT EXISTS wa_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL UNIQUE,             -- alamat WA dari gateway (…@s.whatsapp.net atau …@lid)
  phone TEXT,                           -- nomor (628…) kalau diketahui
  name TEXT,                            -- nama profil WA pelanggan
  mode TEXT NOT NULL DEFAULT 'bot',     -- bot | manusia (manusia = bot diam sampai dikembalikan)
  handoff_reason TEXT,                  -- kenapa dioper ke admin
  handoff_at TEXT,
  paused_until TEXT,                    -- admin membalas dari HP → bot diam sampai waktu ini
  last_message_at TEXT,
  last_preview TEXT,
  unread INTEGER NOT NULL DEFAULT 0,    -- pesan pelanggan yang belum dibuka di website
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_wa_contacts_last ON wa_contacts (last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_contacts_mode ON wa_contacts (mode);

-- Isi percakapan.
CREATE TABLE IF NOT EXISTS wa_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES wa_contacts (id) ON DELETE CASCADE,
  direction TEXT NOT NULL,              -- in | out
  author TEXT NOT NULL,                 -- pelanggan | bot | admin | sistem
  kind TEXT NOT NULL DEFAULT 'text',    -- text | image | audio | video | document | sticker | other
  body TEXT NOT NULL DEFAULT '',
  wa_id TEXT UNIQUE,                    -- id pesan WhatsApp (mencegah dobel saat gateway mengirim ulang)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_wa_messages_contact ON wa_messages (contact_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_bot_recent ON wa_messages (author, created_at);

-- Basis pengetahuan CS: satu-satunya sumber jawaban bot.
CREATE TABLE IF NOT EXISTS wa_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,               -- toko | produk | faq | order | jam | kebijakan
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_wa_knowledge_cat ON wa_knowledge (category, sort, id);

-- Contoh awal supaya editor tidak kosong. Sengaja NONAKTIF (active = 0): isinya tebakan, jadi bot belum
-- boleh memakainya. Selama basis pengetahuan kosong, semua chat dioper ke admin.
-- Isi & aktifkan dari website → WhatsApp CS → Basis pengetahuan.
INSERT INTO wa_knowledge (category, title, content, sort, active) VALUES
  ('toko', 'Tentang toko', 'Nama toko: (isi nama toko). Kami menjual (isi jenis produk). Sapa pelanggan dengan "kak".', 0, 0),
  ('jam', 'Jam buka', 'Senin–Sabtu 08.00–17.00 WIB. Minggu & tanggal merah libur. Chat di luar jam tetap dibalas bot; admin membalas di jam kerja.', 0, 0),
  ('order', 'Cara order', '1. Kirim nama, alamat lengkap, nomor HP, dan pesanan.
2. Admin mengirim total + ongkir.
3. Transfer, lalu kirim bukti transfer di chat ini.
4. Pesanan dikirim maksimal 1x24 jam kerja setelah pembayaran dicek.', 0, 0);

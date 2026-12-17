# Asisten AI Pribadi

Asisten AI pribadi ala "AI Chief of Staff" yang hidup di Telegram dan jalan di Cloudflare Workers.

## Fitur

- **Chat bebas** — "ingetin aku meeting sama Budi besok jam 10" → tugas + pengingat tercatat.
- **Approval-first** — forward pesan/screenshot chat WhatsApp atau kirim voice note → AI mengekstrak komitmen & deadline, lalu mengusulkan tugas dengan tombol ✅ Simpan / ❌ Buang.
- **Voice note** — ditranskrip otomatis (Whisper di Workers AI), lalu dirangkum.
- **Second brain** — "catat bahwa…" disimpan, bisa ditanya balik kapan saja.
- **Pengingat otomatis** — 60 menit sebelum deadline (atau jam yang kamu minta), dengan tombol Selesai / Tunda 1 jam.
- **Briefing pagi 07:00 & rekap malam 21:00 WIB** dikirim otomatis.
- **Kenal kamu** — `/profil` memulai wawancara 5–7 pertanyaan; koreksi seperti "jangan panggil aku bro" disimpan sebagai preferensi permanen.
- **Konteks otomatis** — setiap pesan otomatis dilengkapi catatan & tugas yang relevan (pencarian kata kunci, tanpa biaya AI), dan jawaban menyebut sumbernya.
- **Privat** — bot hanya melayani `OWNER_CHAT_ID`; semua data ada di database D1 milikmu sendiri.
- **WhatsApp CS** — bot CS terpisah untuk nomor WhatsApp toko: membalas pelanggan dari basis pengetahuan, mengoper komplain/bukti transfer ke kamu lewat Telegram. Lihat [WhatsApp CS](#whatsapp-cs).

## Website admin

Buka `https://asisten-ai.<subdomain>.workers.dev` → klik **Kirim kode ke Telegram** → masukkan kode 6 digit dari bot. Sesi berlaku 30 hari.

- **Dashboard** — agenda hari ini, yang terlewat, usulan yang menunggu approval, catatan terbaru, dan *Tangkap cepat*.
- **Kantor 3D** — kantor low-poly (terinspirasi [Claw3D](https://github.com/iamlukethedev/Claw3D)) berisi 7 "karyawan" AI: Haiku, Opus, Whisper, Gemma, Pengingat, Briefing, dan Claude (MCP). Mereka bergerak sesuai aktivitas asli dari tabel `activity`: duduk mengetik saat bekerja, jalan ke papan tugas / arsip catatan / kotak Gmail saat memakai tool, dan santai ke pantry atau sofa saat menganggur. Ada kotak perintah untuk menyuruh tim langsung. Kodenya ada di `web/src/office/`; three.js hanya dimuat di halaman ini.
- **Tugas** — filter per status/waktu, cari, ubah, tandai selesai, setujui/buang usulan.
- **Second Brain** — semua catatan, cari & filter per tag.
- **Chat AI** — otak & riwayat yang sama dengan bot Telegram.
- **Profil & Memori** — profil kamu (hasil wawancara `/profil` atau ditulis sendiri) dan daftar preferensi permanen; keduanya ikut dibaca di setiap percakapan.
- **WhatsApp CS** — status gateway, daftar percakapan & isinya, tombol Bot/Manusia per kontak, editor basis pengetahuan, dan kotak *Coba bot*.
- **Sistem** — status bot/webhook/model, kirim briefing manual, reset riwayat.

### Struktur tim AI

- **CEO**: review mingguan tiap Minggu 20:00 WIB (atau `/review` / tombol di Kantor 3D). Membaca data tugas, memori, hasil marketing, dan laporan operasional, memberi arahan ke kedua manajer, lalu menetapkan **fokus minggu ini** yang ikut dibaca semua agen (`src/ceo.ts`).
- **Manajer Operasional** membawahi Haiku, Opus, Whisper, Gemma, Pengingat, Briefing, dan Claude. Memeriksa kesehatan tim tanpa AI (kendala, jatah Puter, beban kerja), dimasukkan ke briefing, dan di Kantor 3D menghampiri agen yang bermasalah (`src/ops.ts`).
- **Manajer Marketing** menerima permintaan marketing dari Haiku (tool `delegate_marketing`) dan menugaskan **Copywriter**, **Perencana Konten**, **Analis Iklan**, atau **Riset**. Hasilnya dikirim utuh ke pemilik dan disimpan sebagai catatan bertag `marketing` (`src/marketing.ts`). Penulisan konten (Copywriter, Perencana Konten, "Bikin 5 konten mirip", Studio Konten) **selalu Claude Opus** lewat Hermes lokal: kalau Opus tidak bisa dihubungi, tugas gagal dengan alasannya (bisa dicoba lagi), tidak diam-diam ditulis Gemma.

### Riset Kompetitor (Meta Ad Library)

- Menu **Marketing → Riset Kompetitor**: daftar pantauan (kata kunci / page id), semua iklan kompetitor dengan **lama tayang** (iklan yang bertahan lama biasanya pemenang), angle, kekuatan hook, promo, dan klaim berisiko. Tombol **Analisis tim marketing** meminta agen Riset merangkum pola pemenang + 5 ide iklan (jadi catatan).
- **Scan lengkap (gambar, video, duplikat, urutan impresi)** dibaca langsung dari halaman Ad Library di browser oleh ekstraktor `web/public/adlibrary-extract.js`:
  - **Bookmarklet "Kirim ke Second Brain"** (seret dari halaman Riset Kompetitor ke bookmark bar Chrome) → buka Ad Library, urutkan impresi, klik → data dibawa lewat `#fragment` ke `/impor-iklan` dan disimpan (Facebook memblokir fetch ke situs lain).
  - **Claude dengan browser**: sama, ke `/impor-iklan#k=<INGEST_KEY>&d=...` atau tool MCP `save_competitor_ads`. Laporan bedah iklan lengkap disimpan dengan `save_competitor_report` (atau field `report` di ingest).
  - Tanpa browser: `ads_library_search` dari konektor Meta (tanpa media). Endpoint mentah: `POST /api/competitors/ingest` + header `x-ingest-key`.
- **Media**: gambar & sampul video disalin ke KV `MEDIA` (link Facebook kedaluwarsa); video iklan pemenang (impresi ≤10 / duplikat ≥3 / tayang ≥60 hari, ≤20 MB) juga disalin. Video lain diputar dari link terbaru (diperbarui tiap scan). Dicicil di cron 5 menit (batas 50 subrequest).
- **"Bikin 5 konten mirip"** di setiap iklan (galeri & laporan): Manajer Marketing menugaskan Perencana Konten (iklan video → naskah per adegan) atau Copywriter (gambar/teks) lewat antrean `JOBS` (`{type:"remix"}`), hasilnya minimal 5 konten (hook, naskah, caption, CTA, catatan produksi) di tab **Konten tim**, jadi catatan, dan dikabarkan ke Telegram.
- **Laporan bedah iklan** (tab Laporan): ringkasan, peta topik, pemenang dengan video, pola hook, peringatan klaim, rencana prioritas. Dibuat agen Riset (tombol) atau dikirim Claude.
- **Penilaian**: [Jev AI](https://jev-ai.pro) kalau secret `JEV_API_KEY` diisi (`npx wrangler secret put JEV_API_KEY`); kalau kredit habis (402) / key salah → otomatis dinilai tim AI (Workers AI, gratis), Jev dicoba lagi 12 jam kemudian.
- Kode: `src/competitors.ts`, `web/src/pages/Competitors.tsx`.

### Studio Konten (avatar → produk → storyboard → video)

- Menu **Marketing → Studio Konten** (atau tombol **Buat di Studio** di iklan kompetitor). Tiap tahap dikerjakan tim AI (Opus) lewat antrean, divalidasi, bisa diedit, dan harus **disetujui** sebelum tahap berikutnya (pola [Archify](https://github.com/tt-a1i/archify)): **Avatar** (pelanggan + karakter video AI dengan deskripsi konsistensi), **Produk** (angle, 5 hook, jawaban keberatan, klaim yang dihindari), **Storyboard** (adegan ≤ batas klip: Sora 4/8/12 dtk, Grok ≤15 dtk), **Hasil** (prompt per klip).
- **Hasil video**: mode prompt (gratis — tempel di ChatGPT/Sora atau Grok Imagine, unggah videonya), atau otomatis lewat API kalau secret `OPENAI_API_KEY` (Sora, `sora-2`) / `XAI_API_KEY` (Grok Imagine, butuh foto karakter) diisi. Video disimpan di KV `MEDIA` (≤24 MB/klip), diputar berurutan.
- **Biar Claude yang membuat (gratis, akun Grok/ChatGPT sendiri)**: dengan Claude desktop + Claude in Chrome, Claude mengambil pekerjaan lewat `POST /api/studio/agent` (header `x-ingest-key`), membuat tiap klip di browser pemilik, lalu mengunggah ke tautan bertanda tangan `/api/studio/browser-upload` (gagal → `/api/studio/browser-status`). Klip yang tidak kunjung dikirim dalam 45 menit ditandai gagal.
- **Peta alur** gaya Archify (lajur per tahap, klik simpul untuk menelusuri jalur) dan ekspor **IR workflow Archify** (`/api/studio/:id/archify`, lolos `archify validate`) untuk dirender jadi diagram interaktif resmi.
- Kode: `src/studio.ts`, `web/src/pages/Studio.tsx`.

### Memori jangka panjang (ala [mem0](https://github.com/mem0ai/mem0), gratis)

- Setelah tiap obrolan (Telegram & Chat AI), Gemma di Workers AI mengambil **fakta tahan lama** (tim, klien, rencana, angka) dan menyimpannya ke tabel `memories`. Fakta hanya ditambah, tidak pernah ditimpa; yang mirip ≥ 0,9 dengan fakta lama dilewati.
- **Pencarian gabungan**: makna (`@cf/baai/bge-m3` + Vectorize `asisten-ai-memory`), kata kunci, dan nama/entitas, digabung dengan reciprocal rank fusion. Fakta yang lebih baru sedikit diutamakan. Dipakai di konteks otomatis setiap pesan, tool `search_memory`/`search_notes`, MCP, dan pencarian catatan di website.
- Semua fakta bisa dicari, ditambah, dan dihapus di **Profil & Memori**. Tombol **Indeks ulang** membangun ulang vektor catatan & memori (atau `/status?secret=…&reindex`).
- Kode: `src/memory.ts`.

Modul baru (mis. Marketing & Riset) ditambahkan di `web/src/components/Layout.tsx` (menu) dan `web/src/App.tsx` (halaman), dengan endpoint di `src/api.ts`.

## Arsitektur

```
Telegram ──webhook──▶ Worker /telegram ──▶ Queue ──▶ consumer
                                                     ├─ Workers AI (Whisper) untuk voice note
                                                     ├─ Claude via Puter (utama) / GLM-5.3 Flash Workers AI (cadangan)
                                                     └─ D1: tasks, notes, history
Cron (tiap 5 menit / 07:00 / 21:00) ──▶ pengingat & briefing ──▶ Telegram
```

| File | Isi |
|---|---|
| `src/index.ts` | Route webhook, consumer queue, perintah, tombol approval, cron |
| `src/mcp.ts`, `src/oauth.ts` | Server MCP untuk Claude & halaman izin OAuth |
| `src/google.ts` | OAuth Google, Gmail (cari/baca/draf), Drive (cari/baca/simpan) |
| `src/api.ts`, `src/auth.ts` | REST API website admin & login kode Telegram |
| `web/` | Website admin (React + Vite + Tailwind), build ke `web/dist` |
| `src/agent.ts` | Prompt sistem, tool, dan loop Claude |
| `src/db.ts` | Query D1 |
| `src/telegram.ts` | Klien Telegram Bot API |
| `src/time.ts` | Konversi zona waktu (default WIB, `TIMEZONE_OFFSET`) |
| `migrations/` | Skema database |

## Setup

Panduan lengkap (termasuk untuk menduplikasi ke orang lain): **[docs/DUPLIKASI.md](docs/DUPLIKASI.md)**.

Singkatnya: akun Cloudflare (Free), bot Telegram dari [@BotFather](https://t.me/BotFather), Node.js 20+, lalu

```bash
npm install
npm run setup   # membuat D1, KV, Queue, Vectorize; isi wrangler.jsonc; secret; migrasi; deploy; webhook
```

Skrip `scripts/setup.mjs` aman diulang (resource yang ada dipakai ulang). Nama pemilik, zona waktu, dan chat ID ada di `"vars"` `wrangler.jsonc`; `PUBLIC_URL` boleh kosong (diambil dari alamat request).

## Konektor Claude (MCP)

Second Brain juga tersedia sebagai server MCP di `https://asisten-ai.<subdomain>.workers.dev/mcp`, sehingga Claude (desktop, web, HP) bisa membaca & menambah tugas, catatan, dan profil. Gabungkan dengan konektor Gmail/Calendar bawaan Claude, mis. "cek email hari ini, masukkan yang perlu dikerjakan ke tugasku".

1. claude.ai → **Settings → Connectors → Add custom connector**, isi URL di atas.
2. Klik **Connect** → halaman izin Second Brain → masuk dengan kode Telegram → **Izinkan**.

Tool: `get_overview`, `list_tasks`, `add_tasks`, `update_task`, `search_notes`, `add_note`, `update_note`, `get_profile`, `add_preference`. Setiap perubahan dari Claude dikabarkan ke Telegram sebagai bukti. Akses dilindungi OAuth 2.1 (`@cloudflare/workers-oauth-provider`, token di KV `OAUTH_KV`).

## Gmail & Google Drive

Izin yang diminta (minimal): baca Gmail, buat draf (bot **tidak pernah mengirim** email), baca Drive, dan tulis file buatan app sendiri (folder "Second Brain").

1. Buka [console.cloud.google.com](https://console.cloud.google.com) → buat project baru (mis. `asisten-ai`).
2. **APIs & Services → Library** → aktifkan **Gmail API** dan **Google Drive API**.
3. **Google Auth Platform → Branding**: isi nama app & email. **Audience**: External, tambahkan email kamu sebagai test user, lalu klik **Publish app** (status *In production*). Kalau tetap *Testing*, token kedaluwarsa tiap 7 hari.
4. **Clients → Create client** → *Web application* → Authorized redirect URI:
   `https://asisten-ai.<subdomain>.workers.dev/api/google/callback`
5. Simpan kredensialnya:
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put ENCRYPTION_KEY   # string acak, mis. `openssl rand -hex 32`
   ```
6. Website admin → **Sistem → Hubungkan Google**. Layar "Google hasn't verified this app" wajar untuk app pribadi: klik *Advanced → Go to …*, lalu centang semua izin.

Setelah terhubung, asisten bisa: mencari & membaca email, membuat draf balasan, mencari & membaca Docs/Sheets/Slides, dan menyimpan hasil ke Drive. Briefing pagi ikut merangkum email belum dibaca 24 jam terakhir.

## WhatsApp CS

Pelanggan chat ke nomor WhatsApp toko → `wa-gateway` (Baileys, jalan di VPS dengan pm2) meneruskan pesan ke Worker (`POST /api/wa/gateway/incoming`, header `x-wa-key`) → otak CS (`src/wa.ts`) menjawab lewat Hermes dengan prompt khusus CS + basis pengetahuan → gateway mengetik… lalu membalas.

- Bot CS **tidak punya tool** dan tidak melihat tugas, catatan, memori, atau profil pemilik. Jawaban hanya dari basis pengetahuan (menu WhatsApp CS), dengan aturan aman kebijakan Meta/BPOM dan larangan mengarang harga/stok.
- **Oper ke admin** (bot berhenti membalas kontak itu + notifikasi Telegram dengan tombol *Kembalikan ke bot*): komplain, minta bicara dengan orang, bilang sudah transfer, kirim gambar/voice note, info tidak ada di basis pengetahuan, atau otak AI gagal. Aturan kata kunci ada di `src/wa-rules.ts`.
- Membalas sendiri dari HP dengan nomor toko → bot diam untuk kontak itu beberapa jam.
- Tabel: `wa_contacts`, `wa_messages`, `wa_knowledge` (migrasi `0014_whatsapp_cs.sql`). Secret baru: `WA_GATEWAY_KEY`.
- Di Kantor 3D muncul agen **CS WhatsApp** di Divisi Marketing.

Panduan pasang lengkap dari nol (Worker, VPS, pairing, pm2): **[wa-gateway/README.md](wa-gateway/README.md)**.

## Pengaturan

- `MODEL_FAST` — model Claude (Puter) untuk pekerjaan rutin: mencatat, tugas, pertanyaan singkat, briefing (default `claude-haiku-4-5`; bisa diganti `claude-sonnet-5-5`).
- `MODEL_SMART` — model ahli (default `claude-opus-5-5`). Dipanggil otomatis saat model rutin menilai permintaannya rumit (analisis, strategi, riset, tulisan panjang), atau saat pesan berisi "pakai opus" / `/opus`.
- `FALLBACK_MODEL` — model Workers AI gratis yang dipakai kalau jatah Puter habis atau Puter error (default `@cf/google/gemma-4-26b-a4b-it`; pilih model yang tidak berlabel `require_workers_paid` kalau pakai paket Free). Tanpa `PUTER_AUTH_TOKEN`, bot langsung memakai model ini.
- `/status?secret=<TELEGRAM_WEBHOOK_SECRET>` — cek status webhook & konfigurasi.
- `TIMEZONE_OFFSET` — default `+07:00` (WIB). Jadwal cron di `wrangler.jsonc` dalam UTC.
- Log: `npx wrangler tail`.
- Development lokal: `npm run dev` (Worker + website di http://localhost:8787, jalankan `npm run build` dulu) atau `npm run dev:web` untuk hot reload di port 5173.

## Rencana berikutnya

- Google Calendar & Gmail (OAuth) supaya briefing ikut membaca jadwal dan email.
- Notion sync.
- WhatsApp: API resmi WhatsApp tidak bisa membaca chat pribadi, jadi untuk sekarang cukup forward pesan, screenshot, atau voice note ke bot.
- WhatsApp CS Fase 2: membalas dari website, membaca gambar & voice note pelanggan, label lead dari iklan klik-ke-WA, follow-up otomatis untuk yang belum closing, dan laporan percakapan.

# wa-gateway: WhatsApp CS untuk asisten-ai

Program Node kecil yang menyambungkan **satu nomor WhatsApp toko** ke asisten-ai. Pelanggan chat ke nomor itu, lalu bot CS membalas dari basis pengetahuan yang kamu isi di website.

```
Pelanggan WA ──▶ wa-gateway (Baileys, di VPS)
                    │  POST pesan
                    ▼
             Worker Cloudflare /api/wa/gateway/incoming
                    │  riwayat chat + basis pengetahuan CS
                    ▼
             Hermes (laptop, lewat tunnel) → jawaban
                    │
             wa-gateway mengetik… lalu membalas
```

- Gateway hanya **membalas pesan masuk**. Tidak ada broadcast. Grup, status, dan saluran diabaikan.
- Database, riwayat chat, pengaturan, dan notifikasi tetap di asisten-ai (Cloudflare). VPS hanya menjalankan jembatan ini: **tidak butuh port terbuka atau domain**, karena semua koneksinya keluar.
- Bot CS **tidak punya akses** ke tugas, catatan, memori, atau profil pribadimu, dan tidak punya tool. Pelanggan tidak bisa memancing data pribadi lewat chat.

> ⚠️ Baileys bukan API resmi WhatsApp. Selalu ada risiko nomor diblokir, terutama untuk nomor baru atau yang dipakai spam. Pakai nomor khusus toko, jangan dipakai broadcast, dan biarkan pengaman bawaan (gabung pesan, jeda mengetik, batas balasan per menit) tetap menyala.

---

## Yang dibutuhkan

- VPS Linux (contoh di bawah: **Ubuntu 22.04/24.04**), RAM minimal 1 GB, akses SSH sebagai user biasa dengan `sudo`.
- Nomor WhatsApp toko di HP. Disarankan **WhatsApp Business**. HP tetap dipakai seperti biasa; gateway hanya jadi "perangkat tertaut", sama seperti WhatsApp Web.
- Laptop untuk menjalankan perintah `wrangler` di folder `asisten-ai`.

---

## Langkah 1: Siapkan Worker (di laptop)

Jalankan di folder `asisten-ai`:

1. Buat kunci rahasia bersama untuk gateway dan simpan hasilnya sementara (nanti diisi juga di VPS):
   ```bash
   openssl rand -hex 32
   ```
2. Simpan kunci itu sebagai secret Worker (tempel saat diminta):
   ```bash
   npx wrangler secret put WA_GATEWAY_KEY
   ```
3. Buat tabel WhatsApp CS (migrasi `0014_whatsapp_cs.sql`):
   ```bash
   npm run db:migrate
   ```
4. Deploy:
   ```bash
   npm run deploy
   ```

## Langkah 2: Isi basis pengetahuan (di website)

Buka website → **WhatsApp CS** → **Basis pengetahuan**.

- Isi profil toko, produk & harga, FAQ, cara order (termasuk nomor rekening resmi), jam buka, dan kebijakan (ongkir, retur).
- Contoh awal sengaja **nonaktif** karena isinya tebakan. Ubah sesuai tokomu, lalu centang **Aktif**.
- Bot hanya menjawab dari entri aktif. Selama belum ada entri aktif, semua chat langsung dioper ke kamu.
- Uji dulu di tab **Pengaturan & coba bot**: tulis seperti pelanggan, lalu lihat jawabannya. Uji coba ini tidak dikirim ke WhatsApp.

## Langkah 3: Siapkan VPS

Masuk ke VPS:

```bash
ssh user@ALAMAT_IP_VPS
```

Pasang Node.js 22, git, dan pm2:

```bash
sudo apt update && sudo apt install -y curl git
```

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
```

```bash
sudo apt install -y nodejs
```

```bash
sudo npm install -g pm2
```

Cek versinya (Node harus 20.12 atau lebih baru):

```bash
node -v
```

Atur zona waktu VPS ke WIB supaya jam di log mudah dibaca:

```bash
sudo timedatectl set-timezone Asia/Jakarta
```

## Langkah 4: Ambil kode gateway

```bash
git clone https://github.com/willywijayae/asisten-ai.git ~/asisten-ai
```

```bash
cd ~/asisten-ai/wa-gateway && npm ci --omit=dev
```

## Langkah 5: Isi konfigurasi

```bash
cp .env.example .env && nano .env
```

Isi minimal:

| Nama | Isi |
| --- | --- |
| `WORKER_URL` | Alamat Worker, mis. `https://asisten-ai.willywijaya46.workers.dev` |
| `WA_GATEWAY_KEY` | Kunci dari Langkah 1, harus sama persis |
| `PAIRING_NUMBER` | Nomor WA toko, format `628xxxx` (tanpa `+` atau spasi). Kosongkan kalau mau login dengan scan QR |

Simpan dengan `Ctrl+O`, `Enter`, lalu keluar dengan `Ctrl+X`. Lalu kunci izin file supaya hanya kamu yang bisa membacanya:

```bash
chmod 600 .env
```

## Langkah 6: Login WhatsApp pertama kali

Jalankan di depan dulu supaya kodenya terlihat:

```bash
npm start
```

- **Dengan kode pairing** (`PAIRING_NUMBER` diisi): muncul `🔑 Kode pairing: ABCD-EFGH`. Kode yang sama juga tampil di website → WhatsApp CS. Di HP buka **WhatsApp → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon saja**, lalu masukkan kodenya.
- **Dengan QR** (`PAIRING_NUMBER` kosong): QR tampil di terminal. Scan dari **WhatsApp → Perangkat tertaut → Tautkan perangkat**. Kalau QR terlalu besar, perkecil font terminal.

Kalau sudah muncul `✅ WhatsApp tersambung`, hentikan dengan `Ctrl+C`. Sesi tersimpan di folder `auth/`, jadi login berikutnya otomatis.

> Kode atau QR kedaluwarsa? Hentikan dengan `Ctrl+C`, lalu jalankan `npm start` lagi untuk mendapat yang baru.

## Langkah 7: Jalankan terus di latar belakang (pm2)

```bash
pm2 start ecosystem.config.cjs
```

Simpan daftar proses supaya pm2 menjalankannya lagi setelah VPS reboot:

```bash
pm2 save
```

```bash
pm2 startup
```

`pm2 startup` mencetak satu perintah `sudo env PATH=... pm2 startup systemd ...`. **Salin dan jalankan perintah itu.**

## Langkah 8: Cek

- Website → **WhatsApp CS** menunjukkan **Online · +62…**.
- Kirim chat dari nomor lain ke nomor toko, mis. "kak harganya berapa?". Bot menandai dibaca, mengetik beberapa detik, lalu membalas.
- Log langsung:
  ```bash
  pm2 logs wa-gateway
  ```

---

## Cara kerja

| Kejadian | Yang dilakukan bot |
| --- | --- |
| Pelanggan mengirim beberapa pesan beruntun | Ditunggu dulu sampai berhenti mengetik (±7 dtk, maksimal 25 dtk), lalu dijawab sekaligus. |
| Pertanyaan yang ada di basis pengetahuan | Dijawab dengan jeda "mengetik…" 2–6 detik. |
| Info yang tidak tertulis (stok, ongkir khusus, nego) | Bot bilang admin akan mengonfirmasi, lalu **oper ke admin**. |
| Komplain, minta bicara dengan orang, "sudah transfer", kirim gambar/voice note | Langsung **oper ke admin** tanpa bertanya ke AI. |
| Oper ke admin | Bot mengirim pesan penyerahan, berhenti membalas kontak itu, dan kamu dapat notifikasi Telegram (dengan tombol **Kembalikan ke bot**). |
| Kamu membalas sendiri dari HP dengan nomor toko | Bot mendeteksinya dan diam untuk kontak itu selama beberapa jam (atur di Pengaturan, default 3 jam). |
| Hermes (laptop) mati | Bot tetap menjawab memakai otak cadangan Gemma. Kalau semua gagal, chat dioper ke kamu. |
| Lebih dari 25 balasan bot ke satu kontak per jam | Dianggap spam/bot lain, lalu dioper ke admin. |

Pengaman anti-blokir: batas 8 balasan per menit total dan 3 per kontak, centang biru dan indikator mengetik seperti manusia, tidak menyapa duluan, dan tidak membalas pesan lama yang masuk saat gateway mati (lebih dari 30 menit).

Semua angka bisa diubah di `.env` (lihat `.env.example`), lalu jalankan `pm2 restart wa-gateway`.

## Perintah sehari-hari

Lihat log:

```bash
pm2 logs wa-gateway
```

Jalankan ulang:

```bash
pm2 restart wa-gateway
```

Perbarui ke versi terbaru:

```bash
cd ~/asisten-ai && git pull && cd wa-gateway && npm ci --omit=dev && pm2 restart wa-gateway
```

## Masalah umum

| Gejala | Penyebab & solusi |
| --- | --- |
| `Kunci WA_GATEWAY_KEY ditolak Worker` | Isi `WA_GATEWAY_KEY` di `.env` beda dengan secret Worker. Samakan, lalu `pm2 restart wa-gateway`. |
| Website: **Offline** | Gateway mati atau VPS tidak bisa menghubungi Worker. Cek `pm2 status` dan `pm2 logs wa-gateway`. |
| Website: **Menunggu login WhatsApp** | Belum dipairing, atau sesi hilang. Lihat kode/QR di `pm2 logs wa-gateway`. |
| Log: `Sesi WhatsApp keluar (logged out)` | Perangkat tertaut dihapus dari HP. Gateway otomatis menghapus sesi lama dan menampilkan kode/QR baru. Pairing ulang. |
| Log: `Sesi ini dibuka di gateway lain` | Ada dua gateway dengan sesi yang sama. Matikan salah satu, lalu `pm2 restart wa-gateway`. |
| Bot tidak membalas satu kontak | Cek di website: mungkin statusnya **Perlu admin** (tekan **Bot**), atau kamu baru membalas dari HP (**Bot diam**). |
| Bot tidak membalas siapa pun | Cek **Pengaturan → Bot membalas chat pelanggan** dan pastikan ada entri basis pengetahuan yang aktif. |

## Keamanan

- Folder `auth/` adalah **kunci login nomor WhatsApp-mu**. Jangan dibagikan atau di-commit (sudah ada di `.gitignore`). Untuk pindah VPS, salin folder ini, atau pairing ulang.
- Hanya jalankan **satu** gateway per nomor.
- Kunci `WA_GATEWAY_KEY` hanya untuk endpoint gateway. Kalau bocor, buat yang baru (Langkah 1), isi di `.env`, lalu restart.

# Panduan Upload & Hosting MKC CBT (Node.js 20+ & SQLite)

Aplikasi ini berjalan penuh menggunakan **Node.js + Express** dan database **SQLite (`sql.js`)** tanpa ketergantungan Firestore, layanan eksternal, maupun kompilasi C++ native.

## 1. Kebutuhan Server Hosting
- **Node.js versi 20+** (kompatibel penuh dengan **Node.js 20.20.2** maupun Node.js 22+).
- Sistem operasi Linux / VPS / cPanel Node.js / Docker / Railway / Render dengan izin tulis ke folder `data/` untuk menyimpan file database (`data/mkc_cbt.db`).

## 2. Pengaturan Environment (`.env`)
Salin `.env.example` menjadi `.env` pada server hosting (opsional jika menggunakan konfigurasi default):
- `PORT=3000`
- `NODE_ENV=production`
- `DB_PATH=data/mkc_cbt.db` (lokasi penyimpanan database SQLite)
- `SESSION_SECRET=<string-acak-minimal-32-karakter>` (disarankan di produksi agar sesi login tetap aktif saat server restart)
- `SUPER_ADMIN_USERNAME=` & `SUPER_ADMIN_PASSWORD=` *(opsional; jika dikosongkan, Anda bisa mengaktifkan Super Admin langsung dari halaman login saat pertama kali dibuka)*

## 3. Cara Build & Menjalankan di Hosting (Termasuk cPanel / Nodevenv)
```bash
npm install
npm run build
npm start
```

> **Catatan Hosting cPanel (Setup Node.js App):**
> 1. Setelah mengunggah pembaruan file, jalankan `npm install` lalu `npm run build` di virtual environment Node.js Anda.
> 2. Pada menu **Setup Node.js App** di cPanel, isi **Application startup file** dengan `app.cjs`, lalu klik **Save** dan **Restart** agar aplikasi langsung aktif melalui domain Anda (tanpa perlu menjalankan `npm start` secara manual).
> 3. Jika tetap ingin menjalankan manual lewat terminal SSH dengan `npm start` dan muncul `EADDRINUSE` pada port `3000`, isi `.env` terlebih dahulu (misalnya `echo "PORT=3105" > .env`) lalu jalankan `npm start`.

Server akan otomatis membuat folder `data/` beserta seluruh tabel database SQLite (`data/mkc_cbt.db`) pada saat dijalankan pertama kali.

## 4. Backup Database
Untuk membackup seluruh data ujian, akun guru, siswa, soal (termasuk gambar), dan nilai hasil ujian, cukup salin folder/file `data/mkc_cbt.db` secara berkala.

## 5. Catatan Keamanan Exam Mode
Browser web standar tidak dapat menjamin penguncian perangkat 100% pada tingkat sistem operasi. Untuk ujian berisiko tinggi, gunakan perangkat terkelola (*managed device* / Chromebook Kiosk) atau peramban ujian khusus (*Safe Exam Browser*).

# Panduan Deploy GitHub & Koneksi Database Supabase (MKC CBT)

Aplikasi ini mendukung **dua mode database otomatis**:
1. **Supabase PostgreSQL (`supabase.com`)** — aktif otomatis jika variabel `DATABASE_URL` (atau `SUPABASE_DB_URL`) diisi. Cocok untuk hosting web via GitHub (Vercel, Render, Railway, Fly.io, atau VPS).
2. **SQLite Lokal (`sql.js`)** — aktif otomatis sebagai fallback jika `DATABASE_URL` kosong.

---

## 1. Menyiapkan Database di Supabase (`supabase.com`)

1. Buka [supabase.com](https://supabase.com), login, lalu buat **New Project** (pilih region terdekat, misalnya Singapore `ap-southeast-1`, dan catat **Database Password**).
2. Di dashboard proyek Supabase, klik tombol **Connect** di bagian atas (atau masuk ke **Project Settings → Database**).
3. Pada bagian **Connection String → URI**, salin URL **Transaction Pooler** (port `6543`) atau **Session Pooler** (port `5432`), contoh:
   ```
   postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres
   ```
   Ganti `[PASSWORD]` dengan password database Supabase Anda (jika ada karakter khusus seperti `@`, `#`, `?`, encode sebagai URL atau gunakan password alfanumerik).
4. *(Opsional)* Anda juga dapat menjalankan isi file `database/schema.sql` melalui menu **SQL Editor** di Supabase. Jika tidak dijalankan manual, server aplikasi akan otomatis membuat seluruh tabel dan indeks saat pertama kali diakses.

---

## 2. Upload ke GitHub & Deploy Web

### A. Push Proyek ke GitHub
```bash
git init
git add .
git commit -m "Initial MKC CBT with Supabase support"
git branch -M main
git remote add origin https://github.com/<username-anda>/<nama-repo>.git
git push -u origin main
```

### B. Deploy dari GitHub ke Vercel (Gratis & Otomatis)
Proyek sudah dilengkapi `vercel.json` dan `api/index.ts`.
1. Buka [vercel.com](https://vercel.com), klik **Add New → Project**, lalu impor repositori GitHub Anda.
2. Pada bagian **Environment Variables**, tambahkan:
   - `DATABASE_URL` = *(connection string Supabase Anda)*
   - `SESSION_SECRET` = *(string acak minimal 32 karakter agar token login konsisten antar fungsi serverless)*
   - *(Opsional)* `SUPER_ADMIN_USERNAME` dan `SUPER_ADMIN_PASSWORD`
3. Klik **Deploy**. Setelah selesai, buka `https://<domain-anda>/api/health` dan pastikan tampil `"engine": "supabase-postgres"`.

### C. Deploy dari GitHub ke Render / Railway / VPS (Node.js 20+)
1. Hubungkan repositori GitHub Anda ke Render / Railway.
2. Atur **Build Command**: `npm install && npm run build`
3. Atur **Start Command**: `npm start`
4. Tambahkan Environment Variables:
   - `NODE_ENV=production`
   - `DATABASE_URL=<connection-string-supabase-anda>`
   - `SESSION_SECRET=<string-acak-minimal-32-karakter>`
5. Untuk cPanel / Node.js App: isi **Application startup file** dengan `app.cjs` dan tambahkan `DATABASE_URL` pada menu Environment Variables di cPanel.

---

## 3. Verifikasi Koneksi Supabase
- Buka endpoint `/api/health` di browser. Jika terhubung ke Supabase, responsnya akan menampilkan:
  ```json
  {
    "status": "ok",
    "engine": "supabase-postgres",
    "serverTime": "..."
  }
  ```
- Saat pertama kali membuka halaman login (jika `SUPER_ADMIN_PASSWORD` tidak diset di env), Anda dapat langsung membuat akun **Super Admin** pertama, dan data tersebut otomatis tersimpan di tabel `users` pada database Supabase Anda.

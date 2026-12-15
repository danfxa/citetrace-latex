# Panduan Deployment Gratis CiteTrace LaTeX (Skala 100–200 Pengguna)

Arsitektur 100% gratis ini memisahkan komponen aplikasi sesuai kekuatan *free tier* masing-masing layanan sehingga **tidak terbentur batas 1 GB** maupun **RAM Out-of-Memory**:

1. **Frontend Next.js + API** → **Vercel (Hobby Free)** atau **Netlify (Free)** *(~30 MB build)*
2. **Database & Auth (Kolaborator Token + Log Perubahan)** → **Supabase (Free — 500 MB PostgreSQL)**
3. **Backend Python NLP (`all-MiniLM-L6-v2` + PyMuPDF)** → **Hugging Face Spaces (Free Docker — 16 GB RAM, 50 GB Disk)**
4. **Compiler LaTeX** → Fallback otomatis ke **YtoTech Cloud TeXLive** (sudah aktif di `compile/route.ts`)
5. **Storage PDF (Opsional untuk 200 user)** → **Cloudflare R2 (Free — 10 GB, 0 egress)**

---

## Langkah 1 — Setup Database Supabase (Gratis)

1. Buat proyek baru di [supabase.com](https://supabase.com).
2. Buka menu **SQL Editor** → salin seluruh isi [`supabase/schema.sql`](supabase/schema.sql) → klik **Run**.
3. Buka **Project Settings → API** dan catat:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon public key` → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role secret key` → `SUPABASE_SERVICE_ROLE_KEY`

---

## Langkah 2 — Deploy Backend Python NLP ke Hugging Face Spaces (Gratis, 16 GB RAM)

1. Buat Space baru di [huggingface.co/new-space](https://huggingface.co/new-space):
   - **Space SDK**: `Docker` (pilih template **Blank**)
   - **Hardware**: `CPU basic (2 vCPU · 16 GB RAM · Free)`
2. Upload/push hanya isi folder `backend/`:
   - `Dockerfile`
   - `.dockerignore`
   - `requirements.txt`
   - `app/` *(total kode hanya ~76 KB — jangan upload `.venv/` atau `storage/references/`)*
3. Tunggu build selesai (~3–5 menit, PyTorch CPU-only + model `all-MiniLM-L6-v2` otomatis terpasang di dalam image).
4. Setelah status **Running**, cek endpoint kesehatan:
   `https://<username>-<nama-space>.hf.space/health`
5. Catat URL Space tersebut untuk `NLP_API_URL`.

---

## Langkah 3 — Deploy Frontend Next.js ke Vercel atau Netlify (Gratis)

1. Push repositori ke GitHub (pastikan `.gitignore` mengecualikan `node_modules/`, `.venv/`, `.workspace_data/`, `backend/storage/references/`).
2. Impor repositori di **Vercel** atau **Netlify**:
   - **Root Directory**: `frontend`
   - **Build Command**: `npm run build`
3. Tambahkan **Environment Variables** (lihat [`frontend/.env.example`](frontend/.env.example)):
   ```env
   NEXT_PUBLIC_APP_MODE=cloud
   NLP_API_URL=https://<username>-<nama-space>.hf.space
   NEXT_PUBLIC_NLP_API_URL=https://<username>-<nama-space>.hf.space
   NEXT_PUBLIC_SUPABASE_URL=https://<project-id>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
   SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
   ```
4. Klik **Deploy**.

---

## Fitur yang Sudah Siap Dipakai (Lokal maupun Cloud)

- **Kolaborator via Kode Token** (tombol **Kolaborator** di top bar):
  - Generate kode token acak (contoh: `CT-8F4K-92XA`) dengan pilihan peran (`Editor` / `Viewer`), masa berlaku (`24 jam / 7 hari / 30 hari`), dan batas jumlah pengguna (`1–200`).
  - Kolaborator masuk lewat tab **Gabung dengan Kode Token** → otomatis tercatat di daftar anggota dan Log Perubahan.
  - Pemilik proyek bisa menyalin token, mencabut (*revoke*) token kapan saja, dan mengubah/menghapus peran anggota.
- **Log Perubahan & Pemulihan Versi** (tombol **Log Perubahan** di top bar):
  - Mencatat revisi teks (dengan *compact unified diff* `+baris / -baris`), pembuatan/penghapusan file, kompilasi PDF, dan bergabungnya kolaborator.
  - Dilengkapi filter kategori, pencarian penulis/file, tampilan diff warna hijau/merah, serta tombol **Pulihkan Versi Ini (Restore)**.
  - Otomatis menyimpan ke **Supabase PostgreSQL** jika environment variables terpasang, atau ke penyimpanan lokal `.workspace_data/collab/` saat dijalankan di komputer Anda.

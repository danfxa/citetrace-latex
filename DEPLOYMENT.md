# Panduan Deployment Gratis CiteTrace LaTeX di Vercel (Skala 100–200 Pengguna)

Arsitektur 100% gratis ini memisahkan komponen aplikasi sesuai kekuatan *free tier* masing-masing layanan sehingga ringan, cepat, dan aman dari batas kuota build:

1. **Frontend Next.js + API + Auth** → **Vercel (Hobby Free)** *(unlimited Git deploys, 100 GB bandwidth, Fluid Compute hingga 60 detik)*
2. **Database & Auth (Proyek Pribadi, Kolaborator Token, Log Perubahan)** → **Supabase (Free — 500 MB PostgreSQL)**
3. **AI Cek Sitasi Semantik** → **Google Gemini Embedding (`gemini-embedding-001`)** + ekstraksi PDF langsung di browser
4. **Compiler LaTeX** → Fallback otomatis ke **YtoTech Cloud TeXLive** (sudah aktif di `compile/route.ts`)

---

## Langkah 1 — Setup Database Supabase (Gratis)

1. Buat proyek baru di [supabase.com](https://supabase.com).
2. Buka menu **SQL Editor** → salin seluruh isi [`supabase/schema.sql`](supabase/schema.sql) → klik **Run**.
3. Buka **Project Settings → API** dan catat:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `Publishable / anon key` → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `Secret / service_role key` → `SUPABASE_SERVICE_ROLE_KEY`

---

## Langkah 2 — Siapkan API Key Google Gemini (Gratis)

1. Buka [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → klik **Create API Key**.
2. Catat sebagai `GEMINI_API_KEY` (aplikasi menggunakan *2-stage hybrid reranking* agar sangat hemat kuota RPM & RPD gratis Gemini).

---

## Langkah 3 — Deploy ke Vercel (Gratis, Otomatis dari GitHub)

1. Push repositori ke GitHub (`main` branch).
2. Buka [vercel.com](https://vercel.com) → **Add New Project** → pilih repo GitHub Anda (`danfxa/citetrace-latex`).
3. Pada **Project Settings**:
   - **Root Directory**: `frontend`
   - **Framework Preset**: `Next.js`
4. Tambahkan **Environment Variables** untuk Production & Preview:
   ```env
   NEXT_PUBLIC_APP_MODE=cloud
   NEXT_PUBLIC_SUPABASE_URL=https://<project-id>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable-atau-anon-key>
   SUPABASE_SERVICE_ROLE_KEY=<secret-atau-service-role-key>
   GEMINI_API_KEY=<google-ai-studio-api-key>
   ```
5. Klik **Deploy**. Setiap kali Anda melakukan `git push origin main`, Vercel otomatis membangun dan menerbitkan versi terbaru ke URL produksi `https://<nama-proyek>.vercel.app`.

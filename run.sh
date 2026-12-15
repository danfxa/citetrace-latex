#!/bin/bash

# CiteTrace LaTeX - Script Menjalankan Aplikasi Secara Lokal

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$PROJECT_ROOT/backend"
FRONTEND_DIR="$PROJECT_ROOT/frontend"

echo "========================================================"
echo "   Memulai CiteTrace LaTeX Editor (Lokal)"
echo "========================================================"

# Fungsi untuk mematikan semua background process saat Ctrl+C ditekan
cleanup() {
    echo ""
    echo "Menghentikan semua server..."
    kill $(jobs -p) 2>/dev/null
    exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 1. Jalankan Backend Python NLP (Port 8000)
echo "[1/2] Menjalankan Backend Python NLP di port 8000..."
if [ -f "$BACKEND_DIR/.venv/bin/uvicorn" ]; then
    "$BACKEND_DIR/.venv/bin/uvicorn" app.main:app --app-dir "$BACKEND_DIR" --host 127.0.0.1 --port 8000 &
    BACKEND_PID=$!
else
    echo "Virtual environment Python tidak ditemukan. Menjalankan python3 biasa..."
    (cd "$BACKEND_DIR" && python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000) &
    BACKEND_PID=$!
fi

# Tunggu sejenak hingga backend siap
sleep 1

# 2. Jalankan Frontend Next.js (Port 3001)
echo "[2/2] Menjalankan Frontend Next.js di port 3001..."
(cd "$FRONTEND_DIR" && npm run dev -- -p 3001) &
FRONTEND_PID=$!

echo ""
echo "========================================================"
echo "   Aplikasi siap digunakan!"
echo "   👉 Buka di browser: http://localhost:3001"
echo "   👉 Backend NLP API: http://127.0.0.1:8000"
echo "========================================================"
echo "Tekan Ctrl+C untuk menghentikan server."
echo ""

# Menjaga script tetap aktif
wait

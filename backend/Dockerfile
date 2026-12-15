# ============================================================================
# CiteTrace AI — Lightweight CPU-Only Dockerfile for Hugging Face Spaces (Free)
# Free Tier Specs: 16 GB RAM, 2 vCPU, 50 GB Disk, Port 7860
# ============================================================================
FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/app/storage/hf_cache \
    PORT=7860

WORKDIR /app

# Install minimal system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install CPU-only PyTorch first (~180 MB instead of ~2.5 GB CUDA wheel)
RUN pip install --no-cache-dir \
    torch==2.3.1+cpu \
    --index-url https://download.pytorch.org/whl/cpu

# Install backend NLP & PyMuPDF requirements
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Copy only the FastAPI application code (~76 KB)
COPY app /app/app

# Create writable storage directories for HF Spaces non-root user
RUN mkdir -p /app/storage/references /app/storage/hf_cache /app/storage/embedding_cache \
    && chmod -R 777 /app/storage

# Pre-download all-MiniLM-L6-v2 weights into image so cold starts are < 5s
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('all-MiniLM-L6-v2')"

EXPOSE 7860

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]

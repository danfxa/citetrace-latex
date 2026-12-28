# Sandboxed self-hosted TeX Live compilation worker for CiteTrace LaTeX
# Runs as a non-root user with -no-shell-escape and openin_any=p / openout_any=p.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    nodejs \
    texlive-latex-base \
    texlive-latex-recommended \
    texlive-latex-extra \
    texlive-fonts-recommended \
    texlive-science \
    texlive-xetex \
    texlive-bibtex-extra \
    texlive-lang-english \
    lmodern \
  && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /usr/sbin/nologin texworker

WORKDIR /app
COPY server.mjs /app/server.mjs
RUN chown -R texworker:texworker /app

USER texworker

EXPOSE 4001
ENV PORT=4001
ENV MAX_CONCURRENT_JOBS=4
ENV COMPILE_TIMEOUT_MS=45000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/app/server.mjs"]

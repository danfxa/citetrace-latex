# Security Policy

## Security Architecture

CiteTrace LaTeX is designed for academic manuscripts and private research drafts:

- **Sandboxed LaTeX Compilation (`tex-worker/`)**:
  - Runs as an unprivileged non-root user (`texworker`).
  - Always invokes `pdflatex` / `xelatex` with `-no-shell-escape` (disabling `\write18`).
  - Sets `openin_any=p` and `openout_any=p` to prevent reading or writing files outside the isolated per-job temporary directory.
  - Enforces per-job compilation timeouts (`45s`), concurrency caps (`MAX_CONCURRENT_JOBS`), and Docker network isolation (`internal: true`, `cap_drop: ALL`, `read_only: true`).
- **Per-User Project Isolation**:
  - Authenticated sessions use signed `HttpOnly` cookies.
  - Collaborator and Supervisor invite tokens are scoped per project with expiration dates, usage limits, and revocation support.
  - Supervisor accounts are restricted to the rendered PDF review interface and blocked server-side (`403 Forbidden`) from modifying LaTeX source files.
- **Privacy-First Local Mode**:
  - When deployed via `docker compose up` without external cloud keys, all projects, PDFs, compilation, and deterministic BM25 citation matching stay strictly on your own machine or campus server.

## Reporting a Vulnerability

If you discover a security vulnerability (such as LaTeX sandbox escape, authorization bypass, or XSS):

1. **Do not** open a public GitHub issue with exploit details.
2. Please report it privately via GitHub Security Advisories on this repository (`Security` -> `Advisories` -> `Report a vulnerability`) or contact the maintainer directly.
3. Include steps to reproduce and affected file paths if possible. We aim to acknowledge reports within 72 hours.

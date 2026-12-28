# Contributing to CiteTrace LaTeX

Thank you for considering contributing to **CiteTrace LaTeX**! All contributions are released under the project's [MIT License](./LICENSE).

## Getting Started

1. Fork the repository and clone it locally:
   ```bash
   git clone https://github.com/danfxa/citetrace-latex.git
   cd citetrace-latex
   ```
2. Install frontend dependencies and start the development server:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
3. Or run the complete self-hosted stack (Next.js + sandboxed TeX Live worker) with Docker:
   ```bash
   docker compose up --build
   ```

## Verification Before Opening a Pull Request

Run TypeScript typechecking before submitting changes:

```bash
cd frontend
./node_modules/.bin/tsc --noEmit
```

## Areas Where Contributions Are Welcome

- **Deterministic & Local Citation Matching**: Improving multi-column PDF text extraction, equation/table filtering, and offline lexical/semantic matching.
- **Open Annotation Standards**: Exporting/importing Supervisor PDF highlights and strikethroughs in standard PDF XFDF and W3C Web Annotation JSON-LD formats.
- **Visual LaTeX Editor**: Supporting additional LaTeX environments (tables, theorems, custom macros) and keyboard accessibility (WCAG).
- **Self-Hosted Packaging**: Improving Docker/Podman images, Kubernetes/Helm charts, and lightweight TeX Live profiles.

Please read our [Code of Conduct](./CODE_OF_CONDUCT.md) before participating.

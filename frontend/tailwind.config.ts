import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Menlo", "Monaco", "monospace"],
      },
      colors: {
        app: "var(--bg-app)",
        panel: "var(--bg-panel)",
        surface: "var(--bg-surface)",
        hover: "var(--bg-hover)",
        active: "var(--bg-active)",
        subtle: "var(--border-subtle)",
        strong: "var(--border-strong)",
        main: "var(--text-main)",
        secondary: "var(--text-secondary)",
        muted: "var(--text-muted)",
        accent: {
          DEFAULT: "var(--accent-primary)",
          hover: "var(--accent-primary-hover)",
        },
        cite: {
          DEFAULT: "var(--accent-cite)",
          bg: "var(--accent-cite-bg)",
        },
      },
    },
  },
  plugins: [],
};

export default config;

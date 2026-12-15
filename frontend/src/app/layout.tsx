import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CiteTrace LaTeX — AI Citation-Tracked Editor",
  description:
    "Split-pane LaTeX editor with semantic source PDF citation verification and coordinate highlighting.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id" data-theme="warm-light">
      <body className="antialiased overflow-hidden bg-app text-main">
        {children}
      </body>
    </html>
  );
}

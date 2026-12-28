import type { Metadata } from "next";
import type { ReactNode } from "react";
import Nav from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "NOVA - Neural Optimized Variable Architecture",
  description:
    "A from-scratch lossless compression research engine: custom LZ, adaptive context prediction, range coding and a verified archive format. No zlib, no zstd.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#070b14] text-slate-200 antialiased">
        <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(34,211,238,0.10),transparent_55%),radial-gradient(ellipse_at_80%_20%,rgba(139,92,246,0.10),transparent_50%)]" />
        <Nav />
        <main className="mx-auto max-w-6xl px-5 pb-24 pt-10">{children}</main>
        <footer className="border-t border-white/10 py-8 text-center text-xs text-slate-500">
          NOVA is a research prototype. Lossless only - no byte is ever discarded. Compression is computed locally; files are not uploaded.
        </footer>
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "NOVA v0.3 - lossless compression engine",
  description:
    "From-scratch lossless compressor: LZ + range coding, context mixing, raw image/audio/video models, lossless JPEG recompression and parallel batch bundles. No zlib, no zstd.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#070b14] text-slate-200 antialiased">
        <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(34,211,238,0.10),transparent_55%),radial-gradient(ellipse_at_80%_20%,rgba(139,92,246,0.10),transparent_50%)]" />
        <header className="border-b border-white/10">
          <nav className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
            <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-white">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-gradient-to-br from-cyan-300 to-violet-400 text-sm font-bold text-slate-900">N</span>
              NOVA <span className="rounded bg-cyan-400/15 px-1.5 py-0.5 text-xs font-medium text-cyan-200">v0.3</span>
            </Link>
            <div className="flex gap-5 text-sm text-slate-400">
              <Link href="/" className="hover:text-white">Lab</Link>
              <Link href="/selftest" className="hover:text-white">Self-test</Link>
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-5 pb-24 pt-10">{children}</main>
        <footer className="border-t border-white/10 py-8 text-center text-xs text-slate-500">
          Lossless only - no byte is ever discarded. Compression runs locally in your browser; files are not uploaded.
        </footer>
      </body>
    </html>
  );
}

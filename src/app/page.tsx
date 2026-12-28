import Link from "next/link";
import Lab from "@/components/Lab";

const targets = [
  { k: "75%+", v: "target reduction on redundant data" },
  { k: "100%", v: "lossless, CRC32-verified" },
  { k: "0", v: "external compression libraries" },
  { k: "1", v: "unified archive format" },
];

export default function Home() {
  return (
    <div className="space-y-10">
      <section className="max-w-3xl">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-cyan-300">Project NOVA · Neural Optimized Variable Architecture</p>
        <h1 className="mt-3 text-4xl font-bold tracking-tight text-white sm:text-5xl">
          Extreme lossless compression, <span className="bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">built from first principles.</span>
        </h1>
        <p className="mt-4 text-[15px] leading-relaxed text-slate-400">
          NOVA predicts every bit of your file with a deterministic, self-training context-mixing model and codes the surprise with its own range coder.
          It beats gzip -9 and Brotli-11 on the benchmark corpus. When data is random or already
          compressed, NOVA tells you so instead of pretending - no lossless algorithm can shrink those.
        </p>
        <div className="mt-5 flex gap-3 text-sm">
          <Link href="/benchmark" className="rounded-lg border border-white/15 px-4 py-2 text-slate-200 hover:bg-white/5">See the benchmarks</Link>
          <Link href="/research" className="rounded-lg px-4 py-2 text-slate-400 hover:text-white">Architecture & roadmap →</Link>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-4">
        {targets.map((t) => (
          <div key={t.k} className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
            <div className="font-mono text-2xl font-bold text-white">{t.k}</div>
            <div className="text-xs text-slate-500">{t.v}</div>
          </div>
        ))}
      </section>

      <Lab />
    </div>
  );
}

import SelfTest from "@/components/SelfTest";

export const metadata = { title: "NOVA research notes" };

const stages = [
  ["1", "Intelligent File Analyzer", "Shipped", "Magic-number and content classification (ELF/PE/SQLite/JSON/log/CSV/source), order-0/1 entropy, run and repeated-8-gram statistics, x86 branch density, record-stride autocorrelation. Decides whether heavy modelling is worth the CPU."],
  ["2", "Pattern Miner", "Shipped", "Content-anchored sampling of 12-byte windows extended to maximal repeats; reported in the lab. The LZ engine and two match models do the actual long-range exploitation."],
  ["3", "Predictive Model", "Shipped", "Bitwise context mixing: orders 0-4 and 6, sparse, word, word-bigram, column (byte above), field (CSV/log column) and record-stride contexts, two match models (min length 5 and 16), adaptive-rate probability counters, a two-layer gated logistic mixer and two APM/SSE stages."],
  ["4", "Structural Transformation", "Partial", "x86 CALL/JMP target normalisation (exactly invertible) and auto-detected fixed-width record contexts. Next: JSON/XML tokenisation, SQLite page parsing, ELF section splitting."],
  ["5", "Adaptive Entropy Encoder", "Shipped", "Custom carry-less 32-bit binary range coder with 16-bit probabilities (min cost ≈ 0.0003 bit/bit on perfectly predicted data)."],
  ["6", "Recursive Optimization", "Shipped", "Plans strategies from the analysis, encodes each candidate (stored, LZ, CM, CM+x86, CM+records), decodes the winner, compares byte-for-byte and keeps the smallest valid archive. Failing verification falls back to stored."],
  ["7", "NOVA Archive", "Shipped", "Single container: magic, version, method, flags, length, CRC32 of the original, optional filename, model parameters, header CRC32, payload."],
];

const roadmap = [
  ["Custom LZ pattern engine", "v0.1", "Done", "Hash-chain LZ77 with lazy matching, explicit run tokens and repeat-offset tokens, varint stream."],
  ["Adaptive context prediction", "v0.2", "Done", "Predicts bit probabilities from 6-14 contexts; count-based adaptive learning rate."],
  ["Multi-level pattern discovery", "v0.2 → v0.3", "Partial", "Two match models + miner today. Next: suffix-array repeat discovery across multi-GB inputs and cross-file deduplication."],
  ["Custom arithmetic/range coder", "v0.2", "Done", "32-bit carry-less binary coder."],
  ["Structural intelligence", "v0.2 → v0.4", "Partial", "Text/code/log/CSV contexts, x86 transform, record stride. Next: format parsers (JSON, XML, SQLite, ELF, tar)."],
  ["AI-assisted dictionary discovery", "v0.3", "Planned", "Learn a reusable priming dictionary from a file collection; the archive stores only its ID. Pre-training the predictor on the dictionary gives small files a warm start."],
  ["Unified NOVA engine", "v0.5", "Partial", "Optimizer already searches strategies; next: per-block strategy switching and speed tuning (SIMD/WASM, multi-threaded blocks)."],
];

const format = [
  ["0", "4", "Magic", '"NOVA"'],
  ["4", "1", "Format version", "1"],
  ["5", "1", "Method", "0 stored · 1 NOVA-LZ · 2 NOVA-CM"],
  ["6", "1", "Flags", "bit 0 filename present · bits 1-2 transform (0 none, 1 x86)"],
  ["7", "varint", "Original length", "LEB128-style, 7 bits per byte"],
  ["…", "4", "CRC32(original)", "little-endian, IEEE polynomial, hand-written"],
  ["…", "varint + n", "Filename", "optional UTF-8"],
  ["…", "3", "Model parameters", "profile, table bits, record stride (method 2 only)"],
  ["…", "4", "Header CRC32", "covers every preceding header byte"],
  ["…", "rest", "Payload", "LZ token stream or range-coded bit stream"],
];

const badge = (s: string) =>
  s === "Shipped" || s === "Done" ? "bg-emerald-400/15 text-emerald-300" : s === "Partial" ? "bg-amber-400/15 text-amber-300" : "bg-slate-500/20 text-slate-300";

export default function ResearchPage() {
  return (
    <div className="space-y-12">
      <header className="max-w-3xl">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-cyan-300">Research notes</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">How NOVA works, and what it cannot do</h1>
      </header>

      <section className="grid gap-5 md:grid-cols-2">
        <div className="rounded-2xl border border-cyan-400/20 bg-cyan-400/[0.04] p-6">
          <h2 className="text-lg font-semibold text-white">Decision: maximum compression first</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Balanced was proposed, but the research question is how far prediction can go. v0.2 therefore defaults to the &quot;Maximum&quot; level
            (≈0.2 MB/s per pass in JavaScript). A Balanced level (lighter predictor, ≈2× faster) and a Fast level (v0.1 LZ, 20+ MB/s)
            already exist for users who prefer speed, and tuning for speed - WASM/SIMD, parallel blocks, nibble-bucketed hash tables - is scheduled after the ratio ceiling is known.
          </p>
        </div>
        <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.04] p-6">
          <h2 className="text-lg font-semibold text-white">The honest limit</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            There are 2ⁿ files of n bits but fewer than 2ⁿ shorter ones, so no lossless algorithm can shrink every input. NOVA reaches ≥75% only where
            entropy allows it (logs, SQL/CSV exports, boilerplate-heavy code, some binaries). Random and already-compressed data is detected, stored losslessly and costs
            only the {16}-byte header. NOVA never drops information to hit a percentage.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">Predictive reconstruction</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {[
            ["Predict", "Before each bit the model mixes ~16-20 predictions (context statistics, match models) into one probability p."],
            ["Encode the surprise", "The range coder spends −log₂(p) bits on the actual bit. Well-predicted data costs a fraction of a bit per byte."],
            ["Reproduce", "The decoder runs the identical deterministic model on the bits it has already decoded, so no model file is needed. Tables are built with hand-written IEEE basic-operation math (no Math.exp) so every machine agrees bit-for-bit."],
          ].map(([t, d], i) => (
            <div key={t} className="rounded-xl border border-white/10 bg-white/[0.02] p-5">
              <div className="font-mono text-xs text-violet-300">0{i + 1}</div>
              <div className="mt-1 font-semibold text-white">{t}</div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">The seven stages</h2>
        <div className="divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
          {stages.map(([n, name, status, text]) => (
            <div key={n} className="flex gap-4 p-4">
              <div className="font-mono text-sm text-slate-600">{n}</div>
              <div className="flex-1">
                <div className="flex items-center gap-2"><span className="font-semibold text-white">{name}</span><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge(status)}`}>{status}</span></div>
                <p className="mt-1 text-sm leading-relaxed text-slate-400">{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">Roadmap</h2>
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.02]">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="p-3">Technology</th><th className="p-3">Version</th><th className="p-3">Status</th><th className="p-3">Notes</th></tr></thead>
            <tbody>
              {roadmap.map(([t, v, s, n]) => (
                <tr key={t} className="border-t border-white/5 align-top">
                  <td className="p-3 font-medium text-slate-200">{t}</td>
                  <td className="p-3 font-mono text-xs text-slate-400">{v}</td>
                  <td className="p-3"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge(s)}`}>{s}</span></td>
                  <td className="p-3 text-slate-400">{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">Archive format (version 1)</h2>
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.02]">
          <table className="w-full min-w-[560px] font-mono text-xs">
            <thead><tr className="border-b border-white/10 text-left text-slate-500"><th className="p-3">Offset</th><th className="p-3">Bytes</th><th className="p-3">Field</th><th className="p-3">Value</th></tr></thead>
            <tbody>
              {format.map(([o, b, f, v]) => (
                <tr key={f} className="border-t border-white/5"><td className="p-3 text-slate-500">{o}</td><td className="p-3 text-slate-400">{b}</td><td className="p-3 text-slate-200">{f}</td><td className="p-3 text-slate-400">{v}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">Verification</h2>
        <SelfTest />
      </section>
    </div>
  );
}

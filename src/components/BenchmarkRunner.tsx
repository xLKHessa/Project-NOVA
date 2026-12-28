"use client";

import { useEffect, useMemo, useState } from "react";
import type { BenchResult } from "@/lib/nova/bench";
import { fmtBytes, fmtSpeed } from "@/lib/format";

interface CaseMeta {
  id: string;
  name: string;
  category: string;
  source: string;
  note: string;
}

const red = (size: number, orig: number) => (orig ? 1 - size / orig : 0);
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function Cell({ size, orig, best }: { size: number; orig: number; best?: boolean }) {
  const r = red(size, orig);
  return (
    <td className="px-2 py-2.5 text-right font-mono text-[12.5px]">
      <span className={best ? "font-semibold text-cyan-300" : r >= 0.75 ? "text-emerald-300" : "text-slate-300"}>{pct(r)}</span>
      <div className="text-[10px] text-slate-600">{fmtBytes(size)}</div>
    </td>
  );
}

export default function BenchmarkRunner() {
  const [cases, setCases] = useState<CaseMeta[]>([]);
  const [results, setResults] = useState<BenchResult[]>([]);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/benchmark")
      .then((r) => r.json())
      .then((d: { cases: CaseMeta[]; latest: { createdAt: string; results: BenchResult[] } | null }) => {
        setCases(d.cases);
        if (d.latest) {
          setResults(d.latest.results);
          setSavedAt(d.latest.createdAt);
        }
      })
      .catch(() => setError("Could not load the benchmark manifest."));
  }, []);

  const start = async () => {
    setError(null);
    setResults([]);
    setSavedAt(null);
    setDone(0);
    const runId = crypto.randomUUID();
    for (const c of cases) {
      setRunning(c.name);
      try {
        const res = await fetch("/api/benchmark", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseId: c.id, runId }) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const r = (await res.json()) as BenchResult;
        setResults((prev) => [...prev, r]);
        setDone((d) => d + 1);
      } catch (e) {
        setError(`Case "${c.name}" failed: ${e instanceof Error ? e.message : e}`);
        break;
      }
    }
    setRunning(null);
    setSavedAt(new Date().toISOString());
  };

  const summary = useMemo(() => {
    const agg = (rows: BenchResult[]) => {
      const tot = rows.reduce((s, r) => s + r.originalSize, 0);
      const sum = (f: (r: BenchResult) => number) => rows.reduce((s, r) => s + f(r), 0);
      const mean = (f: (r: BenchResult) => number) => (rows.length ? rows.reduce((s, r) => s + red(f(r), r.originalSize), 0) / rows.length : 0);
      return {
        n: rows.length,
        tot,
        v01: mean((r) => r.v01.size),
        v02: mean((r) => r.v02Max.size),
        uni: mean((r) => r.unified.size),
        br: mean((r) => r.refBrotli),
        gz: mean((r) => r.refGzip),
        pooled: tot ? 1 - sum((r) => r.unified.size) / tot : 0,
        meets: rows.filter((r) => red(r.unified.size, r.originalSize) >= 0.75).length,
      };
    };
    const compressible = results.filter((r) => r.category !== "Negative controls");
    return {
      real: agg(compressible.filter((r) => r.source !== "synthetic")),
      all: agg(compressible),
      losslessAll: results.length > 0 && results.every((r) => r.lossless),
    };
  }, [results]);

  const categories = useMemo(() => {
    const order: string[] = [];
    for (const r of results) if (!order.includes(r.category)) order.push(r.category);
    return order;
  }, [results]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <button onClick={start} disabled={!!running || cases.length === 0} className="rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50">
          {running ? "Running…" : results.length ? "Re-run benchmark suite" : "Run benchmark suite"}
        </button>
        {running && (
          <div className="min-w-[260px] flex-1">
            <div className="flex justify-between text-xs text-slate-400"><span>{running}</span><span>{done}/{cases.length}</span></div>
            <div className="mt-1 h-1.5 rounded bg-white/10"><div className="h-1.5 rounded bg-cyan-300 transition-all" style={{ width: `${(done / Math.max(1, cases.length)) * 100}%` }} /></div>
          </div>
        )}
        {!running && savedAt && <span className="text-xs text-slate-500">Saved run · {new Date(savedAt).toLocaleString()}</span>}
        {!running && cases.length > 0 && results.length === 0 && <span className="text-xs text-slate-500">{cases.length} cases · takes roughly a minute (every engine compresses and decompresses each file)</span>}
      </div>
      {error && <div className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{error}</div>}

      {results.length > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Summary label="v0.1 LZ (mean reduction)" value={pct(summary.real.v01)} sub={`real files · ${summary.real.n} cases`} />
            <Summary label="v0.2 predictive (max)" value={pct(summary.real.v02)} sub="same real files" accent />
            <Summary label="Unified NOVA" value={pct(summary.real.uni)} sub={`Brotli-11 ref ${pct(summary.real.br)} · gzip-9 ref ${pct(summary.real.gz)}`} accent />
            <Summary label="Lossless round-trips" value={summary.losslessAll ? "100%" : "FAILURES"} sub={`${results.length} files × 3-5 engines, byte-compared`} ok={summary.losslessAll} />
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            Means are per-file averages over real/derived files (negative controls excluded). Including the synthetic generators the unified mean is <span className="font-mono text-slate-300">{pct(summary.all.uni)}</span>;
            {" "}{summary.all.meets}/{summary.all.n} compressible cases reach the 75% target. Synthetic data is far more repetitive than real data - treat those rows as engine stress tests, not claims.
            Brotli/gzip columns come from Node&apos;s zlib and are used <em>only</em> as measurement baselines; NOVA never calls them.
          </p>

          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.02]">
            <table className="w-full min-w-[980px] text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3 text-left font-semibold">Test file</th>
                  <th className="px-2 py-3 text-right font-semibold">Size</th>
                  <th className="px-2 py-3 text-right font-semibold">v0.1 LZ</th>
                  <th className="px-2 py-3 text-right font-semibold">v0.2 bal.</th>
                  <th className="px-2 py-3 text-right font-semibold">v0.2 max</th>
                  <th className="px-2 py-3 text-right font-semibold text-cyan-300">Unified</th>
                  <th className="px-2 py-3 text-right font-semibold text-slate-600">Brotli-11</th>
                  <th className="px-2 py-3 text-right font-semibold text-slate-600">gzip-9</th>
                  <th className="px-2 py-3 text-right font-semibold">Enc / Dec (max)</th>
                  <th className="px-2 py-3 text-right font-semibold">Model RAM</th>
                  <th className="px-3 py-3 text-center font-semibold">Lossless</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((cat) => (
                  <Group key={cat} cat={cat} rows={results.filter((r) => r.category === cat)} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            Archive overhead: {results[0].headerBytes}-{results[0].headerBytes + 3} bytes per file (magic, version, method, length, CRC32, header checksum). Incompressible inputs fall back to
            &quot;stored&quot; so they grow by the header only. Speed is single-threaded JavaScript; v0.2 is intentionally optimized for ratio first (balanced-speed tuning is the next milestone).
          </p>
        </>
      )}
    </div>
  );
}

function Group({ cat, rows }: { cat: string; rows: BenchResult[] }) {
  return (
    <>
      <tr className="bg-white/[0.03]"><td colSpan={11} className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-widest text-violet-300">{cat}</td></tr>
      {rows.map((r) => {
        const best = Math.min(r.unified.size, r.v02Max.size);
        return (
          <tr key={r.caseId} className="border-t border-white/5 hover:bg-white/[0.02]">
            <td className="px-4 py-2.5">
              <div className="text-[13px] text-slate-200">{r.name}</div>
              <div className="flex items-center gap-2 text-[10.5px] text-slate-500">
                <span className={`rounded px-1 ${r.source === "real" ? "bg-emerald-400/15 text-emerald-300" : r.source === "derived" ? "bg-sky-400/15 text-sky-300" : "bg-amber-400/15 text-amber-300"}`}>{r.source}</span>
                {r.family} · {r.unified.method}
              </div>
            </td>
            <td className="px-2 py-2.5 text-right font-mono text-[12.5px] text-slate-400">{fmtBytes(r.originalSize)}</td>
            <Cell size={r.v01.size} orig={r.originalSize} />
            <Cell size={r.v02Balanced.size} orig={r.originalSize} />
            <Cell size={r.v02Max.size} orig={r.originalSize} />
            <Cell size={r.unified.size} orig={r.originalSize} best={r.unified.size <= best} />
            <td className="px-2 py-2.5 text-right font-mono text-[12.5px] text-slate-500">{pct(red(r.refBrotli, r.originalSize))}</td>
            <td className="px-2 py-2.5 text-right font-mono text-[12.5px] text-slate-500">{pct(red(r.refGzip, r.originalSize))}</td>
            <td className="px-2 py-2.5 text-right font-mono text-[11.5px] text-slate-400">
              {fmtSpeed(r.originalSize, r.v02Max.compressMs)}<div className="text-slate-600">{fmtSpeed(r.originalSize, r.v02Max.decompressMs)}</div>
            </td>
            <td className="px-2 py-2.5 text-right font-mono text-[12px] text-slate-400">{r.v02Max.modelMemoryMb.toFixed(0)} MB</td>
            <td className="px-3 py-2.5 text-center">{r.lossless ? <span className="text-emerald-400">✓</span> : <span className="text-rose-400">✗</span>}</td>
          </tr>
        );
      })}
    </>
  );
}

function Summary({ label, value, sub, accent, ok }: { label: string; value: string; sub: string; accent?: boolean; ok?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">{label}</div>
      <div className={`mt-1 font-mono text-2xl font-semibold ${ok === false ? "text-rose-400" : ok ? "text-emerald-300" : accent ? "text-cyan-300" : "text-white"}`}>{value}</div>
      <div className="mt-0.5 text-xs text-slate-500">{sub}</div>
    </div>
  );
}

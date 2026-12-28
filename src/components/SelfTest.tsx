"use client";

import { useState } from "react";

interface Report {
  total: number;
  passed: number;
  ms: number;
  failed: { name: string; detail?: string }[];
}

export default function SelfTest() {
  const [r, setR] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setR((await (await fetch("/api/selftest")).json()) as Report);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-5">
      <div className="flex flex-wrap items-center gap-4">
        <button onClick={run} disabled={busy} className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-60">
          {busy ? "Running…" : "Run strict reconstruction tests"}
        </button>
        {r && (
          <span className={`font-mono text-sm ${r.failed.length ? "text-rose-300" : "text-emerald-300"}`}>
            {r.passed}/{r.total} passed · {r.ms} ms
          </span>
        )}
      </div>
      {r && r.failed.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-rose-300">
          {r.failed.map((f) => (
            <li key={f.name}>{f.name}: {f.detail}</li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-500">
        13 edge-case inputs (empty, 1 byte, run-length boundaries, overlapping matches, all byte values, random, x86 opcode edge cases) × 8 strategies, plus CRC32 reference vector,
        varint boundaries, bit-flip/truncation/garbage rejection and the unified optimizer.
      </p>
    </div>
  );
}

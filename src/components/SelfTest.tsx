"use client";

import { useState } from "react";

interface Res {
  total: number;
  passed: number;
  ms: number;
  failed: { name: string; detail?: string }[];
  results: { name: string; ok: boolean }[];
}

export default function SelfTest() {
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/selftest", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setRes((await r.json()) as Res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <button onClick={run} disabled={busy} className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-cyan-300 disabled:opacity-50">
        {busy ? "Running..." : "Run all strict round-trip tests"}
      </button>
      {err && <div className="text-sm text-red-300">{err}</div>}
      {res && (
        <div className="space-y-3">
          <div className={`rounded-lg border p-3 text-sm ${res.failed.length ? "border-red-400/40 bg-red-500/10 text-red-200" : "border-emerald-400/40 bg-emerald-500/10 text-emerald-200"}`}>
            {res.passed}/{res.total} passed in {res.ms} ms
          </div>
          {res.failed.map((f) => (
            <div key={f.name} className="text-sm text-red-300">FAIL {f.name}: {f.detail}</div>
          ))}
          <ul className="max-h-96 overflow-auto rounded-lg border border-white/10 p-3 text-xs text-slate-400">
            {res.results.map((r, i) => (
              <li key={i} className={r.ok ? "" : "text-red-300"}>{r.ok ? "PASS" : "FAIL"} - {r.name}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

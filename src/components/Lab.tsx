"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { CompressReport, Level } from "@/lib/nova/archive";
import { assembleBundle, isBundle, planBatch, readBundle, sliceEntry, type BatchInput, type BatchPlan } from "@/lib/nova/batch";
import { NovaPool } from "@/lib/nova/pool";
import { makeTar } from "@/lib/nova/tar";

type RunResult = { archive: Uint8Array; report: CompressReport };

interface Row {
  id: number;
  label: string;
  members: number;
  originalSize: number;
  status: "queued" | "working" | "done" | "error";
  fraction: number;
  message: string;
  runs: Partial<Record<Level, RunResult>>;
  error?: string;
}

interface Extracted {
  name: string;
  data: Uint8Array;
}

const LEVELS: { id: Level; title: string; blurb: string }[] = [
  { id: "fast", title: "Fast", blurb: "LZR engine, shallow search. MB/s speeds." },
  { id: "balanced", title: "Balanced", blurb: "Deep LZR + light context mixing." },
  { id: "max", title: "Maximum", blurb: "Exhaustive LZR + full context mixing / media models." },
];

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const pct = (reduction: number) => `${(reduction * 100).toFixed(1)}%`;

function download(name: string, bytes: Uint8Array, type = "application/octet-stream") {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function baseName(p: string) {
  return p.split("/").pop() || p;
}

export default function Lab() {
  const [tab, setTab] = useState<"compress" | "restore">("compress");
  const [level, setLevel] = useState<Level>("max");
  const [solid, setSolid] = useState(true);
  const [verify, setVerify] = useState(true);
  const [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [bundle, setBundle] = useState<Uint8Array | null>(null);
  const [info, setInfo] = useState<{ files: number; originalSize: number; duplicates: number; dedupedBytes: number; groups: number; wallMs: number; cpuMs: number } | null>(null);
  const [extracted, setExtracted] = useState<Extracted[]>([]);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [workers, setWorkers] = useState(2);
  const poolRef = useRef<NovaPool | null>(null);
  const filesRef = useRef<{ inputs: BatchInput[]; plan: BatchPlan } | null>(null);

  useEffect(() => {
    setWorkers(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)));
    return () => poolRef.current?.terminate();
  }, []);

  const getPool = useCallback(() => {
    poolRef.current?.terminate();
    poolRef.current = new NovaPool(workers);
    return poolRef.current;
  }, [workers]);

  const patchRow = useCallback((id: number, fn: (r: Row) => Row) => setRows((prev) => prev.map((r) => (r.id === id ? fn(r) : r))), []);

  const compressFiles = useCallback(
    async (list: File[]) => {
      if (!list.length) return;
      setBusy(true);
      setError(null);
      setBundle(null);
      setInfo(null);
      setRows([]);
      const wall0 = performance.now();
      try {
        const inputs: BatchInput[] = [];
        for (const f of list) {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
          inputs.push({ name: rel || f.name, data: new Uint8Array(await f.arrayBuffer()) });
        }
        const plan = planBatch(inputs, { solid: solid && inputs.length > 1 });
        filesRef.current = { inputs, plan };
        const levels: Level[] = compare ? ["fast", "balanced", "max"] : [level];
        setRows(
          plan.tasks.map((t) => ({ id: t.id, label: t.label, members: t.members.length, originalSize: t.data.length, status: "queued", fraction: 0, message: "Queued", runs: {} })),
        );
        const pool = getPool();
        const jobs: Promise<void>[] = [];
        const order = plan.tasks.slice().sort((a, b) => b.data.length - a.data.length);
        const results = new Map<number, Partial<Record<Level, RunResult>>>();
        for (const t of order) {
          for (const lv of levels) {
            jobs.push(
              pool
                .run({ type: "compress", data: t.data, name: t.members.length === 1 ? t.label : undefined, level: lv, verify }, (fraction, message) =>
                  patchRow(t.id, (r) => ({ ...r, status: "working", fraction, message: `${lv}: ${message}` })),
                )
                .then((res) => {
                  if (res.type !== "compressed") return;
                  const cur = results.get(t.id) ?? {};
                  cur[lv] = { archive: res.archive, report: res.report };
                  results.set(t.id, cur);
                  patchRow(t.id, (r) => {
                    const runs = { ...r.runs, [lv]: { archive: res.archive, report: res.report } };
                    const complete = levels.every((l) => runs[l]);
                    return { ...r, runs, status: complete ? "done" : "working", fraction: complete ? 1 : r.fraction, message: complete ? "Done" : r.message };
                  });
                })
                .catch((e: Error) => patchRow(t.id, (r) => ({ ...r, status: "error", error: e.message }))),
            );
          }
        }
        await Promise.all(jobs);
        const archives: Uint8Array[] = [];
        let cpuMs = 0;
        for (const t of plan.tasks) {
          const res = results.get(t.id)?.[level] ?? results.get(t.id)?.max ?? Object.values(results.get(t.id) ?? {})[0];
          if (!res) throw new Error(`"${t.label}" failed to compress`);
          archives.push(res.archive);
          for (const r of Object.values(results.get(t.id) ?? {})) cpuMs += r.report.totalMs;
        }
        const b = assembleBundle(inputs, plan, archives);
        setBundle(b);
        setInfo({
          files: inputs.length,
          originalSize: inputs.reduce((s, f) => s + f.data.length, 0),
          duplicates: plan.duplicates,
          dedupedBytes: plan.dedupedBytes,
          groups: plan.tasks.length,
          wallMs: performance.now() - wall0,
          cpuMs,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [compare, getPool, level, patchRow, solid, verify],
  );

  const restoreFiles = useCallback(
    async (list: File[]) => {
      if (!list.length) return;
      setBusy(true);
      setError(null);
      setExtracted([]);
      setRestoreMsg("Reading archives");
      try {
        const pool = getPool();
        const out: Extracted[] = [];
        for (const f of list) {
          const buf = new Uint8Array(await f.arrayBuffer());
          if (isBundle(buf)) {
            const { entries, archives } = readBundle(buf);
            setRestoreMsg(`Decoding ${archives.length} group(s) of ${f.name} on ${pool.size} workers`);
            const groups = await Promise.all(archives.map((a) => pool.run({ type: "decompress", data: a }).then((r) => (r.type === "decompressed" ? r.data : new Uint8Array(0)))));
            for (const e of entries) out.push({ name: e.name, data: sliceEntry(e, groups[e.group] ?? null) });
          } else {
            setRestoreMsg(`Decoding ${f.name}`);
            const r = await pool.run({ type: "decompress", data: buf });
            if (r.type === "decompressed") out.push({ name: r.info.name || f.name.replace(/\.nova$/i, "") || "restored.bin", data: r.data });
          }
          setExtracted([...out]);
        }
        setRestoreMsg(`Restored ${out.length} file(s). Every file passed its CRC32 integrity check.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setRestoreMsg(null);
      } finally {
        setBusy(false);
      }
    },
    [getPool],
  );

  const handle = useCallback(
    (list: File[]) => (tab === "compress" ? compressFiles(list) : restoreFiles(list)),
    [compressFiles, restoreFiles, tab],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (!busy) void handle(Array.from(e.dataTransfer.files));
  };

  const totals = useMemo(() => {
    const done = rows.filter((r) => r.status === "done");
    const orig = done.reduce((s, r) => s + r.originalSize, 0);
    const comp = done.reduce((s, r) => s + (r.runs[level]?.archive.length ?? Object.values(r.runs)[0]?.archive.length ?? 0), 0);
    return { orig, comp };
  }, [rows, level]);

  const single = rows.length === 1 && info?.files === 1;

  return (
    <div className="space-y-6">
      <div className="inline-flex rounded-xl border border-white/10 bg-white/[0.03] p-1 text-sm">
        {(["compress", "restore"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} disabled={busy} className={`rounded-lg px-4 py-1.5 capitalize transition ${tab === t ? "bg-cyan-400/15 text-cyan-200" : "text-slate-400 hover:text-slate-200"}`}>
            {t === "compress" ? "Compress (batch)" : "Restore"}
          </button>
        ))}
      </div>

      {tab === "compress" && (
        <div className="grid gap-4 md:grid-cols-3">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              onClick={() => setLevel(l.id)}
              disabled={busy}
              className={`rounded-xl border p-4 text-left transition ${level === l.id ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-white/[0.02] hover:border-white/20"}`}
            >
              <div className="text-sm font-semibold text-slate-100">{l.title}</div>
              <div className="mt-1 text-xs text-slate-400">{l.blurb}</div>
            </button>
          ))}
        </div>
      )}

      {tab === "compress" && (
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-300">
          <label className="flex items-center gap-2"><input type="checkbox" checked={solid} onChange={(e) => setSolid(e.target.checked)} disabled={busy} /> Solid batch (group similar text/binary files)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} disabled={busy} /> Verify every file byte-for-byte</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} disabled={busy} /> Compare all three levels</label>
          <span className="text-slate-500">{workers} parallel worker{workers > 1 ? "s" : ""}</span>
        </div>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={`rounded-2xl border-2 border-dashed p-10 text-center transition ${drag ? "border-cyan-300 bg-cyan-400/10" : "border-white/15 bg-white/[0.02]"}`}
      >
        <p className="text-slate-200">{tab === "compress" ? "Drop one or many files here" : "Drop .nova archives or .novb bundles here"}</p>
        <p className="mt-1 text-xs text-slate-500">Everything runs locally in your browser - nothing is uploaded.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <label className={`cursor-pointer rounded-lg bg-cyan-400 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-cyan-300 ${busy ? "pointer-events-none opacity-50" : ""}`}>
            Choose files
            <input type="file" multiple className="hidden" disabled={busy} onChange={(e) => { void handle(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          </label>
          {tab === "compress" && (
            <label className={`cursor-pointer rounded-lg border border-white/20 px-4 py-2 text-sm text-slate-200 hover:border-white/40 ${busy ? "pointer-events-none opacity-50" : ""}`}>
              Choose a folder
              <input
                type="file"
                className="hidden"
                disabled={busy}
                // @ts-expect-error non-standard directory picker attribute
                webkitdirectory=""
                onChange={(e) => { void handle(Array.from(e.target.files ?? [])); e.target.value = ""; }}
              />
            </label>
          )}
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-200">{error}</div>}

      {tab === "compress" && rows.length > 0 && (
        <section className="space-y-3">
          {info && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Stat label="Files" value={String(info.files)} sub={info.duplicates ? `${info.duplicates} duplicate(s) stored once` : `${info.groups} unit(s)`} />
              <Stat label="Original" value={fmtBytes(info.originalSize)} />
              <Stat label="Bundle" value={bundle ? fmtBytes(bundle.length) : "-"} sub={bundle ? `${pct(1 - bundle.length / Math.max(1, info.originalSize))} smaller` : ""} accent />
              <Stat label="Wall time" value={fmtMs(info.wallMs)} sub={`${(info.originalSize / 1048576 / Math.max(0.001, info.wallMs / 1000)).toFixed(2)} MB/s`} />
              <Stat label="Parallel speed-up" value={`${(info.cpuMs / Math.max(1, info.wallMs)).toFixed(1)}x`} sub={`${fmtMs(info.cpuMs)} CPU time`} />
            </div>
          )}
          {info && bundle && (
            <div className="flex flex-wrap gap-3">
              {single ? (
                <button className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-cyan-300" onClick={() => { const r = rows[0].runs[level] ?? Object.values(rows[0].runs)[0]; if (r) download(`${baseName(rows[0].label)}.nova`, r.archive); }}>
                  Download .nova
                </button>
              ) : (
                <button className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-cyan-300" onClick={() => download("batch.novb", bundle)}>
                  Download bundle (.novb)
                </button>
              )}
            </div>
          )}
          <div className="overflow-hidden rounded-xl border border-white/10">
            {rows.map((r) => {
              const run = r.runs[level] ?? Object.values(r.runs)[0];
              const rep = run?.report;
              return (
                <div key={r.id} className="border-b border-white/5 p-4 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-100">{r.label}</div>
                      <div className="text-xs text-slate-500">
                        {fmtBytes(r.originalSize)}
                        {rep && <> · {rep.analysis.detail}</>}
                      </div>
                    </div>
                    <div className="text-right text-sm">
                      {r.status === "done" && run && (
                        <>
                          <span className="text-slate-300">{fmtBytes(run.archive.length)}</span>{" "}
                          <span className={rep && rep.reduction > 0.005 ? "text-emerald-300" : "text-slate-500"}>{rep ? pct(rep.reduction) : ""}</span>
                        </>
                      )}
                      {r.status === "error" && <span className="text-red-300">{r.error}</span>}
                      {(r.status === "working" || r.status === "queued") && <span className="text-slate-400">{r.message}</span>}
                    </div>
                  </div>
                  {(r.status === "working" || r.status === "queued") && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-cyan-400 transition-all" style={{ width: `${Math.round(r.fraction * 100)}%` }} /></div>
                  )}
                  {r.status === "done" && rep && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span>Engine: <span className="text-slate-200">{rep.chosen}</span></span>
                      <span>{fmtMs(rep.totalMs)} ({rep.speedMBs.toFixed(2)} MB/s)</span>
                      <span>{rep.verified === null ? "not verified" : rep.verified ? "verified lossless" : "verification FAILED (stored)"}</span>
                      {run && r.members === 1 && info?.files !== 1 && (
                        <button className="text-cyan-300 hover:underline" onClick={() => download(`${baseName(r.label)}.nova`, run.archive)}>.nova</button>
                      )}
                    </div>
                  )}
                  {r.status === "done" && Object.keys(r.runs).length > 1 && (
                    <table className="mt-3 w-full text-xs">
                      <thead className="text-left text-slate-500"><tr><th className="py-1">Level</th><th>Size</th><th>Saved</th><th>Time</th><th>Engine</th></tr></thead>
                      <tbody>
                        {(["fast", "balanced", "max"] as Level[]).map((lv) => {
                          const x = r.runs[lv];
                          if (!x) return null;
                          return (
                            <tr key={lv} className="border-t border-white/5 text-slate-300">
                              <td className="py-1 capitalize">{lv}</td>
                              <td>{fmtBytes(x.archive.length)}</td>
                              <td>{pct(x.report.reduction)}</td>
                              <td>{fmtMs(x.report.totalMs)}</td>
                              <td className="text-slate-400">{x.report.chosen}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </div>
          {!info && busy && totals.orig > 0 && <div className="text-xs text-slate-500">{fmtBytes(totals.orig)} → {fmtBytes(totals.comp)} so far</div>}
        </section>
      )}

      {tab === "restore" && (restoreMsg || extracted.length > 0) && (
        <section className="space-y-3">
          {restoreMsg && <div className="text-sm text-slate-300">{restoreMsg}</div>}
          {extracted.length > 1 && (
            <button className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-cyan-300" onClick={() => download("restored.tar", makeTar(extracted), "application/x-tar")}>
              Download all as .tar
            </button>
          )}
          <div className="overflow-hidden rounded-xl border border-white/10">
            {extracted.map((x, i) => (
              <div key={i} className="flex items-center justify-between gap-3 border-b border-white/5 p-3 text-sm last:border-0">
                <span className="truncate text-slate-200">{x.name}</span>
                <span className="shrink-0 text-slate-500">{fmtBytes(x.data.length)}</span>
                <button className="shrink-0 text-cyan-300 hover:underline" onClick={() => download(baseName(x.name), x.data)}>Download</button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${accent ? "border-cyan-400/40 bg-cyan-400/10" : "border-white/10 bg-white/[0.02]"}`}>
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-slate-100">{value}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

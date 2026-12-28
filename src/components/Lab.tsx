"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ArchiveInfo, CompressEvent, CompressReport, Level } from "@/lib/nova/archive";
import type { WorkerRequest, WorkerResponse } from "@/lib/nova/worker";
import { fmtBytes, fmtMs, fmtPct, fmtSpeed, hex32 } from "@/lib/format";

const STAGES = [
  { name: "File Analyzer", hint: "structure, entropy, file family" },
  { name: "Pattern Miner", hint: "repeated sequences" },
  { name: "Predictive Model", hint: "context mixing over 8-14 models" },
  { name: "Structural Transform", hint: "x86 branches, record strides" },
  { name: "Entropy Encoder", hint: "custom 32-bit range coder" },
  { name: "Recursive Optimization", hint: "keep the smallest valid result" },
  { name: "NOVA Archive", hint: "header, CRC32, verification" },
];

const LEVELS: { id: Level; title: string; blurb: string }[] = [
  { id: "max", title: "Maximum", blurb: "All models + strategy search. ~0.2 MB/s per pass." },
  { id: "balanced", title: "Balanced", blurb: "Lighter predictor. ~0.4 MB/s." },
  { id: "fast", title: "Fast", blurb: "v0.1 LZ engine only. 20+ MB/s." },
];

type StageState = { status: "idle" | "active" | "done"; message: string; fraction: number };

interface CompressResult {
  report: CompressReport;
  archive: Uint8Array;
  fileName: string;
}
interface RestoreResult {
  info: ArchiveInfo;
  data: Uint8Array;
  ms: number;
  fileName: string;
}

function blobUrl(data: Uint8Array, type = "application/octet-stream") {
  return URL.createObjectURL(new Blob([data as BlobPart], { type }));
}

function makeSample(kind: "log" | "csv" | "random"): { name: string; data: Uint8Array } {
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  if (kind === "random") {
    const d = new Uint8Array(200000);
    for (let i = 0; i < d.length; i++) d[i] = (rnd() * 256) | 0;
    return { name: "random-control.bin", data: d };
  }
  let s = "";
  if (kind === "log") {
    const paths = ["/api/users", "/api/orders", "/login", "/static/app.js", "/index.html"];
    let t = 0;
    while (s.length < 200000) {
      t += (rnd() * 5) | 0;
      const hh = String(8 + Math.floor(t / 3600)).padStart(2, "0");
      s += `2024-05-01 ${hh}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(t % 60).padStart(2, "0")} INFO  web-${(rnd() * 4) | 0} GET ${paths[(rnd() * paths.length) | 0]} 200 ${(rnd() * 9000) | 0}ms\n`;
    }
    return { name: "sample-server.log", data: new TextEncoder().encode(s) };
  }
  s = "id,name,city,plan,balance\n";
  const names = ["Ada", "Ben", "Cleo", "Dev", "Eli", "Fay"];
  const cities = ["Oslo", "Lima", "Pune", "Cairo", "Austin"];
  let id = 1000;
  while (s.length < 200000) {
    id += 1 + ((rnd() * 2) | 0);
    s += `${id},${names[(rnd() * 6) | 0]},${cities[(rnd() * 5) | 0]},${["free", "pro"][(rnd() * 2) | 0]},${(rnd() * 900).toFixed(2)}\n`;
  }
  return { name: "sample-customers.csv", data: new TextEncoder().encode(s) };
}

export default function Lab() {
  const workerRef = useRef<Worker | null>(null);
  const reqId = useRef(0);
  const [mode, setMode] = useState<"compress" | "restore">("compress");
  const [level, setLevel] = useState<Level>("max");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stages, setStages] = useState<StageState[]>(STAGES.map(() => ({ status: "idle", message: "", fraction: 0 })));
  const [progress, setProgress] = useState<number | null>(null);
  const [cResult, setCResult] = useState<CompressResult | null>(null);
  const [rResult, setRResult] = useState<RestoreResult | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number } | null>(null);
  const [urls, setUrls] = useState<{ archive?: string; restored?: string }>({});
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  const resetWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = new Worker(new URL("../lib/nova/worker.ts", import.meta.url), { type: "module" });
    return workerRef.current;
  }, []);

  const handleEvent = useCallback((e: CompressEvent) => {
    setStages((prev) => {
      const next = prev.map((s) => ({ ...s }));
      const st = next[e.stage];
      st.message = e.message;
      st.fraction = e.fraction ?? st.fraction;
      st.status = e.fraction !== undefined && e.fraction >= 1 ? "done" : "active";
      return next;
    });
  }, []);

  const finishCompress = useCallback((archive: Uint8Array, report: CompressReport, name: string) => {
    setStages((p) => p.map((s) => ({ ...s, status: "done" })));
    setCResult({ report, archive, fileName: name });
    setUrls((u) => {
      if (u.archive) URL.revokeObjectURL(u.archive);
      return { ...u, archive: blobUrl(archive) };
    });
    setBusy(false);
  }, []);

  const finishRestore = useCallback((data: Uint8Array, info: ArchiveInfo, ms: number, name: string) => {
    setRResult({ info, data, ms, fileName: info.name ?? (name.replace(/\.nova$/i, "") || "restored.bin") });
    setUrls((u) => {
      if (u.restored) URL.revokeObjectURL(u.restored);
      return { ...u, restored: blobUrl(data) };
    });
    setBusy(false);
    setProgress(null);
  }, []);

  /** Same engine on the main thread - only used if the Web Worker cannot start. */
  const runOnMainThread = useCallback(
    async (buffer: ArrayBuffer, name: string) => {
      try {
        const eng = await import("@/lib/nova/archive");
        await new Promise((r) => setTimeout(r, 30));
        if (mode === "compress") {
          const { archive, report } = eng.compress(new Uint8Array(buffer), { level, name, verify: true, onEvent: handleEvent });
          finishCompress(archive, report, name);
        } else {
          const t = performance.now();
          const { data, info } = eng.decompress(new Uint8Array(buffer));
          finishRestore(data, info, performance.now() - t, name);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      }
    },
    [finishCompress, finishRestore, handleEvent, level, mode],
  );

  const run = useCallback(
    (buffer: ArrayBuffer, name: string) => {
      setError(null);
      setCResult(null);
      setRResult(null);
      setProgress(null);
      setBusy(true);
      setFileInfo({ name, size: buffer.byteLength });
      setStages(STAGES.map(() => ({ status: "idle", message: "", fraction: 0 })));
      const id = ++reqId.current;
      let worker: Worker;
      try {
        worker = resetWorker();
      } catch {
        void runOnMainThread(buffer, name);
        return;
      }
      let started = false;
      worker.onerror = (ev) => {
        ev.preventDefault();
        if (!started && buffer.byteLength > 0) {
          void runOnMainThread(buffer, name); // worker failed to boot: run inline
        } else {
          setError(ev.message || "Worker crashed (the file may be too large for this browser's memory).");
          setBusy(false);
        }
      };
      worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        if (m.id !== id) return;
        started = true;
        if (m.type === "event") handleEvent(m.event);
        else if (m.type === "progress") setProgress(m.fraction);
        else if (m.type === "compressed") finishCompress(new Uint8Array(m.archive), m.report, name);
        else if (m.type === "decompressed") finishRestore(new Uint8Array(m.data), m.info, m.ms, name);
        else if (m.type === "error") {
          setError(m.message);
          setBusy(false);
        }
      };
      const req: WorkerRequest =
        mode === "compress"
          ? { id, type: "compress", buffer, name, level, verify: true }
          : { id, type: "decompress", buffer };
      // small files are copied (so the inline fallback keeps its data); large ones are transferred
      if (buffer.byteLength > 64 << 20) worker.postMessage(req, [buffer]);
      else worker.postMessage(req);
    },
    [finishCompress, finishRestore, handleEvent, level, mode, resetWorker, runOnMainThread],
  );

  const onFile = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      run(buf, file.name);
    },
    [run],
  );

  const onSample = (kind: "log" | "csv" | "random") => {
    const s = makeSample(kind);
    const buf = s.data.buffer.slice(s.data.byteOffset, s.data.byteOffset + s.data.byteLength) as ArrayBuffer;
    run(buf, s.name);
  };

  const cancel = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setBusy(false);
    setError("Cancelled.");
  };

  const rep = cResult?.report;

  return (
    <div className="space-y-6">
      {/* mode switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-1">
          {(["compress", "restore"] as const).map((m) => (
            <button
              key={m}
              disabled={busy}
              onClick={() => {
                setMode(m);
                setCResult(null);
                setRResult(null);
                setError(null);
              }}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition ${mode === m ? "bg-cyan-400 text-slate-950" : "text-slate-400 hover:text-white"}`}
            >
              {m === "compress" ? "Compress" : "Restore .nova"}
            </button>
          ))}
        </div>
        {mode === "compress" && (
          <div className="grid grid-cols-3 gap-2">
            {LEVELS.map((l) => (
              <button
                key={l.id}
                disabled={busy}
                onClick={() => setLevel(l.id)}
                title={l.blurb}
                className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${level === l.id ? "border-cyan-400/60 bg-cyan-400/10 text-cyan-200" : "border-white/10 bg-white/[0.02] text-slate-400 hover:border-white/20"}`}
              >
                <div className="text-[13px] font-semibold">{l.title}</div>
                <div className="hidden text-[10.5px] opacity-70 sm:block">{l.blurb}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f && !busy) onFile(f);
        }}
        onClick={() => !busy && inputRef.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition ${drag ? "border-cyan-400 bg-cyan-400/5" : "border-white/15 bg-white/[0.02] hover:border-white/30"} ${busy ? "cursor-progress opacity-70" : ""}`}
      >
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={mode === "restore" ? ".nova" : undefined}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = "";
          }}
        />
        <div className="text-lg font-semibold text-white">
          {busy ? (mode === "compress" ? "Compressing…" : "Reconstructing…") : mode === "compress" ? "Drop a file to compress" : "Drop a .nova archive to restore"}
        </div>
        <p className="mx-auto mt-1 max-w-xl text-sm text-slate-400">
          {mode === "compress"
            ? "Source code, logs, text, CSV/SQL exports, executables and binary data. Everything runs locally in a Web Worker - nothing is uploaded."
            : "NOVA decodes the archive with the exact deterministic predictor it was written with, then verifies the CRC32 before giving you the file."}
        </p>
        {fileInfo && <p className="mt-3 font-mono text-xs text-slate-500">{fileInfo.name} · {fmtBytes(fileInfo.size)}</p>}
        {mode === "compress" && !busy && (
          <div className="mt-5 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()}>
            <span className="self-center text-xs text-slate-500">or try:</span>
            {([["log", "Server log"], ["csv", "CSV export"], ["random", "Random bytes (control)"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => onSample(k)} className="rounded-md border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300 hover:bg-white/10">
                {label}
              </button>
            ))}
          </div>
        )}
        {busy && (
          <div className="mt-5" onClick={(e) => e.stopPropagation()}>
            <button onClick={cancel} className="rounded-md border border-rose-400/40 px-3 py-1 text-xs text-rose-300 hover:bg-rose-400/10">Cancel</button>
          </div>
        )}
      </div>

      {error && <div className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{error}</div>}

      {/* pipeline */}
      {(busy || cResult) && mode === "compress" && (
        <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-500">NOVA pipeline</h3>
          <ol className="grid gap-2 md:grid-cols-7">
            {STAGES.map((s, i) => {
              const st = stages[i];
              return (
                <li key={s.name} className={`rounded-lg border p-3 transition ${st.status === "done" ? "border-emerald-400/30 bg-emerald-400/5" : st.status === "active" ? "border-cyan-400/50 bg-cyan-400/10" : "border-white/10 bg-white/[0.02]"}`}>
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white">
                    <span className={`inline-block h-1.5 w-1.5 rounded-full ${st.status === "done" ? "bg-emerald-400" : st.status === "active" ? "animate-pulse bg-cyan-300" : "bg-slate-600"}`} />
                    {i + 1}. {s.name}
                  </div>
                  <div className="mt-1 min-h-[2.4em] text-[10.5px] leading-snug text-slate-500">{st.message || s.hint}</div>
                  {st.status === "active" && st.fraction > 0 && st.fraction < 1 && (
                    <div className="mt-2 h-1 rounded bg-white/10"><div className="h-1 rounded bg-cyan-300" style={{ width: `${st.fraction * 100}%` }} /></div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {mode === "restore" && busy && progress !== null && (
        <div className="h-1.5 rounded bg-white/10"><div className="h-1.5 rounded bg-cyan-300" style={{ width: `${progress * 100}%` }} /></div>
      )}

      {/* compress result */}
      {rep && cResult && mode === "compress" && (
        <section className="space-y-5">
          <div className="grid gap-4 md:grid-cols-4">
            <Stat label="Original" value={fmtBytes(rep.originalSize)} />
            <Stat label="NOVA archive" value={fmtBytes(rep.archiveSize)} accent />
            <Stat label="Reduction" value={fmtPct(rep.reduction)} accent={rep.meetsTarget} sub={rep.meetsTarget ? "75% target met" : "below 75% target"} />
            <Stat label="Speed" value={fmtSpeed(rep.originalSize, rep.totalMs - rep.verifyMs)} sub={`${fmtMs(rep.totalMs - rep.verifyMs)} + ${fmtMs(rep.verifyMs)} verify`} />
          </div>

          <div className={`rounded-xl border px-4 py-3 text-sm ${rep.meetsTarget ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" : rep.analysis.compressibility === "none" ? "border-amber-400/30 bg-amber-400/10 text-amber-200" : "border-sky-400/30 bg-sky-400/10 text-sky-200"}`}>
            {rep.meetsTarget
              ? `This file contained exploitable redundancy: ${fmtBytes(rep.originalSize)} → ${fmtBytes(rep.archiveSize)}.`
              : rep.analysis.compressibility === "none"
                ? `This data looks like it has no exploitable redundancy (${rep.analysis.entropy0.toFixed(2)} bits/byte, ${rep.analysis.detail}). NOVA kept it stored losslessly rather than inflating it - no lossless algorithm can reduce such data by 75%.`
                : `NOVA found the smallest valid representation, ${fmtPct(rep.reduction)}. The 75% target is only reachable for highly redundant data; this file's statistics set a lower bound.`}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {urls.archive && (
              <a href={urls.archive} download={`${cResult.fileName}.nova`} className="rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300">
                Download {cResult.fileName}.nova ({fmtBytes(rep.archiveSize)})
              </a>
            )}
            <span className={`rounded-full border px-3 py-1 text-xs ${rep.verified ? "border-emerald-400/40 text-emerald-300" : "border-rose-400/40 text-rose-300"}`}>
              {rep.verified ? "✓ Byte-for-byte reconstruction verified · CRC32 " : "Verification failed"}
              {rep.verified && <span className="font-mono">sealed</span>}
            </span>
            <span className="text-xs text-slate-500">Archive overhead: {rep.headerBytes} bytes · winner: {rep.chosen}</span>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Recursive optimization - candidates tested">
              <div className="space-y-2.5">
                {[...rep.candidates].sort((a, b) => a.size - b.size).map((c, i) => (
                  <div key={c.label + c.size}>
                    <div className="flex justify-between text-xs">
                      <span className={i === 0 ? "font-semibold text-cyan-200" : "text-slate-400"}>{i === 0 && "★ "}{c.label}</span>
                      <span className="font-mono text-slate-400">{fmtBytes(c.size)} · {fmtPct(1 - c.size / Math.max(1, rep.originalSize))}{c.ms > 0 && ` · ${fmtMs(c.ms)}`}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded bg-white/10"><div className={`h-1.5 rounded ${i === 0 ? "bg-cyan-300" : "bg-slate-500"}`} style={{ width: `${Math.min(100, (c.size / Math.max(1, rep.originalSize)) * 100)}%` }} /></div>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel title="File analysis">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <Row k="Family" v={rep.analysis.detail} />
                <Row k="Compressibility" v={rep.analysis.compressibility} />
                <Row k="Order-0 entropy" v={`${rep.analysis.entropy0.toFixed(3)} bits/byte`} />
                <Row k="Order-1 entropy" v={`${rep.analysis.entropy1.toFixed(3)} bits/byte`} />
                <Row k="Repeated 8-grams" v={fmtPct(rep.analysis.repeatFraction)} />
                <Row k="Byte runs" v={fmtPct(rep.analysis.runFraction)} />
                <Row k="x86 branch opcodes" v={String(rep.analysis.x86Calls)} />
                <Row k="Record stride" v={rep.analysis.stride ? `${rep.analysis.stride} bytes` : "none"} />
              </dl>
              {rep.analysis.patterns.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-widest text-slate-500">Pattern miner - top repeats</div>
                  <ul className="space-y-1">
                    {rep.analysis.patterns.slice(0, 5).map((p, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 rounded bg-black/30 px-2 py-1 font-mono text-[11px]">
                        <span className="truncate text-violet-200">{p.preview}</span>
                        <span className="shrink-0 text-slate-500">×{p.count} · {p.length}B</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>
          </div>
        </section>
      )}

      {/* restore result */}
      {rResult && mode === "restore" && (
        <section className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <Stat label="Archive" value={fmtBytes(rResult.info.total)} />
            <Stat label="Restored" value={fmtBytes(rResult.data.length)} accent />
            <Stat label="Method" value={rResult.info.methodName} small />
            <Stat label="Decode time" value={fmtMs(rResult.ms)} sub={fmtSpeed(rResult.data.length, rResult.ms)} />
          </div>
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
            ✓ Header checksum and original-data CRC32 <span className="font-mono">{hex32(rResult.info.crc)}</span> verified - the reconstruction is bit-identical to the original.
          </div>
          {urls.restored && (
            <a href={urls.restored} download={rResult.fileName} className="inline-block rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300">
              Download {rResult.fileName}
            </a>
          )}
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, sub, accent, small }: { label: string; value: string; sub?: string; accent?: boolean; small?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">{label}</div>
      <div className={`mt-1 font-mono font-semibold ${small ? "text-base" : "text-2xl"} ${accent ? "text-cyan-300" : "text-white"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-500">{title}</h3>
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-mono text-slate-200">{v}</dd>
    </>
  );
}

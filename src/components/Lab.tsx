"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import type { Level } from "@/lib/nova/archive";
import { assembleBundle, isBundle, planBatch, readBundle, sliceEntry, type BatchInput } from "@/lib/nova/batch";
import { archiveNameFor, baseName, layoutRestored, stemOf, type Restored } from "@/lib/nova/nova";
import { NovaPool } from "@/lib/nova/pool";
import { makeZip } from "@/lib/nova/zip";
import { fmtBytes, fmtMs, saved } from "./format";
import { HistoryPanel, useHistory } from "./History";

interface Row {
  id: number;
  label: string;
  originalSize: number;
  compressedSize?: number;
  engine?: string;
  fraction: number;
  message: string;
}

interface Packed {
  name: string;
  data: Uint8Array;
  files: number;
  originalSize: number;
  duplicates: number;
  ms: number;
}

type Unpacked = Restored & { source: string };

const LEVELS: { id: Level; title: string; blurb: string }[] = [
  { id: "fast", title: "Fast", blurb: "Quickest. Light models for media." },
  { id: "balanced", title: "Balanced", blurb: "Good ratio at moderate speed." },
  { id: "max", title: "Maximum", blurb: "Smallest output. Slower on large text." },
];

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** one file -> the file itself; several -> a ZIP holding one folder */
function deliver(u: Unpacked) {
  if (!u.folder) download(u.files[0].name, u.files[0].data);
  else download(`${stemOf(u.source)}.zip`, makeZip(u.files, stemOf(u.source)));
}

type DirPicker = (opts: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle>;

async function saveAsFolder(u: Unpacked) {
  const picker = (window as unknown as { showDirectoryPicker: DirPicker }).showDirectoryPicker;
  const parent = await picker({ mode: "readwrite" });
  // never merge into an existing folder
  let name = stemOf(u.source);
  for (let i = 2; ; i++) {
    try {
      await parent.getDirectoryHandle(name);
      name = `${stemOf(u.source)} (${i})`;
    } catch (e) {
      if ((e as DOMException).name === "TypeMismatchError") name = `${stemOf(u.source)} (${i})`;
      else break;
    }
  }
  const root = await parent.getDirectoryHandle(name, { create: true });
  for (const f of u.files) {
    const parts = f.name.split("/");
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const out = await handle.createWritable();
    await out.write(f.data.slice().buffer as ArrayBuffer);
    await out.close();
  }
}

/** Files dropped from the desktop, including whole folders. */
async function filesFromDrop(dt: DataTransfer): Promise<{ file: File; path: string }[]> {
  const entries = Array.from(dt.items, (i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return Array.from(dt.files, (file) => ({ file, path: file.name }));
  const out: { file: File; path: string }[] = [];
  const visit = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ file, path: prefix + entry.name });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const child of batch) await visit(child, `${prefix}${entry.name}/`);
    }
  };
  for (const e of entries) await visit(e, "");
  return out;
}

export default function Lab() {
  const [level, setLevel] = useState<Level>("max");
  const [solid, setSolid] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [packed, setPacked] = useState<Packed | null>(null);
  const [restored, setRestored] = useState<Unpacked[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [canPickFolder, setCanPickFolder] = useState(false);
  const poolRef = useRef<NovaPool | null>(null);
  const history = useHistory();
  const { record } = history;

  useEffect(() => {
    // browser capability, only known after mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanPickFolder("showDirectoryPicker" in window && window.self === window.top);
    return () => poolRef.current?.terminate();
  }, []);

  const newPool = () => {
    poolRef.current?.terminate();
    poolRef.current = new NovaPool(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)));
    return poolRef.current;
  };

  const patch = (id: number, p: Partial<Row>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const compressFiles = useCallback(
    async (inputs: BatchInput[]) => {
      const start = performance.now();
      const single = inputs.length === 1;
      if (single) inputs = [{ name: baseName(inputs[0].name), data: inputs[0].data }];
      const plan = planBatch(inputs, { solid: solid && !single });
      setRows(plan.tasks.map((t) => ({ id: t.id, label: t.label, originalSize: t.data.length, fraction: 0, message: "Queued" })));
      const pool = newPool();
      const archives: Uint8Array[] = new Array(plan.tasks.length);
      await Promise.all(
        plan.tasks
          .slice()
          .sort((a, b) => b.data.length - a.data.length)
          .map(async (t) => {
            const res = await pool.run(
              { type: "compress", data: t.data, name: t.members.length === 1 ? baseName(t.label) : undefined, level, verify: true },
              (fraction, message) => patch(t.id, { fraction, message }),
            );
            if (res.type !== "compressed") return;
            archives[t.id] = res.archive;
            patch(t.id, { fraction: 1, message: "Verified", compressedSize: res.archive.length, engine: res.report.chosen });
          }),
      );
      const data = single ? archives[0] : assembleBundle(inputs, plan, archives);
      const result: Packed = {
        name: archiveNameFor(inputs.map((f) => f.name)),
        data,
        files: inputs.length,
        originalSize: inputs.reduce((s, f) => s + f.data.length, 0),
        duplicates: plan.duplicates,
        ms: performance.now() - start,
      };
      setPacked(result);
      void record({ name: result.name, fileCount: result.files, originalSize: result.originalSize, compressedSize: data.length, level, durationMs: result.ms });
    },
    [level, solid, record],
  );

  const restoreArchives = useCallback(async (archives: BatchInput[]) => {
    const pool = newPool();
    const decode = async (data: Uint8Array) => {
      const r = await pool.run({ type: "decompress", data });
      if (r.type !== "decompressed") throw new Error("Unexpected worker reply");
      return r;
    };
    for (const a of archives) {
      setBusy(`Restoring ${a.name}`);
      let entries: BatchInput[];
      if (isBundle(a.data)) {
        const bundle = readBundle(a.data);
        const groups = await Promise.all(bundle.archives.map(async (g) => (await decode(g)).data));
        entries = bundle.entries.map((e) => ({ name: e.name, data: sliceEntry(e, groups[e.group] ?? null) }));
      } else {
        const r = await decode(a.data);
        entries = [{ name: r.info.name || stemOf(a.name), data: r.data }];
      }
      const u: Unpacked = { ...layoutRestored(entries, a.name), source: a.name };
      setRestored((prev) => [...prev, u]);
      deliver(u);
    }
  }, []);

  const handle = useCallback(
    async (list: { file: File; path: string }[]) => {
      if (!list.length) return;
      setBusy("Reading files");
      setError(null);
      setRows([]);
      setPacked(null);
      setRestored([]);
      try {
        const total = list.reduce((s, f) => s + f.file.size, 0);
        if (total > 1 << 30) throw new Error("The browser version handles up to 1 GB at a time.");
        const inputs: BatchInput[] = [];
        for (const { file, path } of list) inputs.push({ name: path, data: new Uint8Array(await file.arrayBuffer()) });
        // only .nova archives -> restore them; anything else -> compress
        if (inputs.every((f) => /\.(nova|novb)$/i.test(f.name))) await restoreArchives(inputs);
        else {
          setBusy("Compressing");
          await compressFiles(inputs);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [compressFiles, restoreArchives],
  );

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? [], (file) => ({ file, path: file.webkitRelativePath || file.name }));
    e.target.value = "";
    void handle(list);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (busy) return;
    filesFromDrop(e.dataTransfer)
      .then(handle)
      .catch(() => setError("Could not read the dropped items."));
  };

  const cancel = () => {
    poolRef.current?.terminate();
    setBusy(null);
  };

  return (
    <div className="space-y-6">
      <fieldset disabled={!!busy} className="grid gap-3 sm:grid-cols-3">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            onClick={() => setLevel(l.id)}
            aria-pressed={level === l.id}
            className={`rounded-xl border p-4 text-left transition disabled:opacity-60 ${level === l.id ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-white/[0.02] hover:border-white/25"}`}
          >
            <div className="font-semibold text-white">{l.title}</div>
            <div className="mt-1 text-sm text-slate-400">{l.blurb}</div>
          </button>
        ))}
      </fieldset>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={`rounded-2xl border-2 border-dashed p-10 text-center transition ${drag ? "border-cyan-300 bg-cyan-400/10" : "border-white/15"}`}
      >
        <p className="text-lg font-medium text-white">{busy ?? "Drop files or a folder to compress, or a .nova to restore"}</p>
        <p className="mt-1 text-sm text-slate-400">Everything runs in your browser. Files are never uploaded.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm">
          {busy ? (
            <button onClick={cancel} className="rounded-lg border border-white/20 px-4 py-2 text-slate-200 hover:bg-white/5">
              Cancel
            </button>
          ) : (
            <>
              <label className="cursor-pointer rounded-lg bg-cyan-400 px-4 py-2 font-medium text-slate-950 hover:bg-cyan-300 focus-within:ring-2 focus-within:ring-white">
                Choose files
                <input type="file" multiple className="sr-only" onChange={onPick} />
              </label>
              <label className="cursor-pointer rounded-lg border border-white/20 px-4 py-2 text-slate-200 hover:bg-white/5 focus-within:ring-2 focus-within:ring-white">
                Choose folder
                <input type="file" className="sr-only" onChange={onPick} {...({ webkitdirectory: "" } as object)} />
              </label>
            </>
          )}
        </div>
        <label className="mt-4 inline-flex items-center gap-2 text-sm text-slate-400">
          <input type="checkbox" checked={solid} disabled={!!busy} onChange={(e) => setSolid(e.target.checked)} className="accent-cyan-400" />
          Group similar small files for a better ratio
        </label>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">
          {error}
        </p>
      )}

      {packed && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-5">
          <div>
            <div className="text-2xl font-semibold text-white">{saved(packed.originalSize, packed.data.length)} smaller</div>
            <div className="mt-1 text-sm text-slate-300">
              {packed.files} file(s): {fmtBytes(packed.originalSize)} → {fmtBytes(packed.data.length)} in {fmtMs(packed.ms)}
              {packed.duplicates > 0 && `, ${packed.duplicates} duplicate(s) stored once`}. Verified byte for byte.
            </div>
          </div>
          <button onClick={() => download(packed.name, packed.data)} className="max-w-full truncate rounded-lg bg-emerald-300 px-5 py-2.5 font-medium text-slate-950 hover:bg-emerald-200">
            Download {packed.name}
          </button>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-2xl border border-white/10 bg-white/[0.02]">
          {rows.map((r) => (
            <li key={r.id} className="px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 flex-1 truncate text-slate-200">{r.label}</span>
                <span className="text-slate-500">{r.engine ?? r.message}</span>
                <span className="tabular-nums text-slate-400">
                  {fmtBytes(r.originalSize)}
                  {r.compressedSize !== undefined && ` → ${fmtBytes(r.compressedSize)}`}
                </span>
                <span className="w-16 text-right tabular-nums text-cyan-300">{r.compressedSize !== undefined ? saved(r.originalSize, r.compressedSize) : ""}</span>
              </div>
              {r.compressedSize === undefined && busy && (
                <div className="mt-2 h-1 overflow-hidden rounded bg-white/10">
                  <div className="h-full bg-cyan-400 transition-all" style={{ width: `${Math.round(r.fraction * 100)}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {restored.map((u, i) => (
        <div key={i} className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-white">
              {u.folder ? `Folder "${stemOf(u.source)}" with ${u.files.length} files` : u.files[0].name} <span className="text-sm text-slate-300">restored and checksum verified</span>
            </div>
            <div className="flex gap-3 text-sm">
              {u.folder && canPickFolder && (
                <button
                  onClick={() => saveAsFolder(u).catch((e: Error) => e.name !== "AbortError" && setError(e.message))}
                  className="rounded-lg bg-emerald-300 px-4 py-2 font-medium text-slate-950 hover:bg-emerald-200"
                >
                  Save as folder
                </button>
              )}
              <button onClick={() => deliver(u)} className="rounded-lg border border-white/20 px-4 py-2 text-slate-100 hover:bg-white/5">
                {u.folder ? "Download folder (.zip)" : "Download again"}
              </button>
            </div>
          </div>
          {u.folder && (
            <ul className="mt-3 max-h-64 overflow-auto text-sm">
              {u.files.map((f) => (
                <li key={f.name} className="flex justify-between gap-4 py-1">
                  <button onClick={() => download(baseName(f.name), f.data)} className="min-w-0 truncate text-left text-slate-200 underline decoration-white/20 hover:text-cyan-200">
                    {f.name}
                  </button>
                  <span className="shrink-0 tabular-nums text-slate-400">{fmtBytes(f.data.length)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      <HistoryPanel data={history.data} error={history.error} onClear={history.clear} />
    </div>
  );
}

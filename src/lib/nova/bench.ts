/**
 * Benchmark harness: runs v0.1 (LZ), v0.2-balanced and v0.2-max on one input, verifies strict
 * byte-for-byte reconstruction, and records ratio, speed, model memory and archive overhead.
 */
import { analyze } from "./analyzer";
import { METHOD_CM, METHOD_LZ, compressWith, decompress, inspectArchive, strideSpec, type Spec } from "./archive";
import { estimateCmMemory } from "./cm";
import { LZ_MAX } from "./lz";
import { TRANSFORM_X86 } from "./transform";
import { bytesEqual } from "./util";

export interface EngineRun {
  label: string;
  size: number;
  compressMs: number;
  decompressMs: number;
  lossless: boolean;
  method: string;
  modelMemoryMb: number;
}

export interface BenchResult {
  caseId: string;
  name: string;
  category: string;
  source: string;
  note: string;
  originalSize: number;
  family: string;
  headerBytes: number;
  v01: EngineRun;
  v02Balanced: EngineRun;
  v02Max: EngineRun;
  unified: EngineRun;
  refGzip: number;
  refBrotli: number;
  lossless: boolean;
  bestSize: number;
  rssMb: number;
}

function runEngine(data: Uint8Array, label: string, spec: Spec): EngineRun {
  const t0 = performance.now();
  const archive = compressWith(data, spec, undefined);
  const compressMs = performance.now() - t0;
  const t1 = performance.now();
  let lossless = false;
  try {
    const { data: back } = decompress(archive);
    lossless = bytesEqual(back, data);
  } catch {
    lossless = false;
  }
  const decompressMs = performance.now() - t1;
  const info = inspectArchive(archive);
  const memory = spec.method === METHOD_CM && info.method === METHOD_CM ? estimateCmMemory(spec.profile ?? 2, data.length) : data.length * 5;
  return { label, size: archive.length, compressMs, decompressMs, lossless, method: info.methodName, modelMemoryMb: memory / 1048576 };
}

export function benchData(
  data: Uint8Array,
  meta: { caseId: string; name: string; category: string; source: string; note: string },
  ref: { gzip: number; brotli: number },
): BenchResult {
  const analysis = analyze(data);
  const v01 = runEngine(data, "NOVA v0.1", { method: METHOD_LZ, lz: LZ_MAX });
  const v02Balanced = runEngine(data, "NOVA v0.2 balanced", { method: METHOD_CM, profile: 1 });
  const v02Max = runEngine(data, "NOVA v0.2 max", { method: METHOD_CM, profile: 2 });
  const runs = [v01, v02Balanced, v02Max];

  // Unified engine = recursive optimization: keep the smallest valid candidate.
  let unified: EngineRun = runs.reduce((a, b) => (b.size < a.size ? b : a));
  if (analysis.family === "executable") {
    const x = runEngine(data, "NOVA v0.2 max + x86", { method: METHOD_CM, profile: 2, transform: TRANSFORM_X86 });
    runs.push(x);
    if (x.size < unified.size) unified = x;
  }
  const st = strideSpec(data, analysis);
  if (st) {
    const x = runEngine(data, `NOVA v0.2 max + records(${st.stride})`, st);
    runs.push(x);
    if (x.size < unified.size) unified = x;
  }
  unified = {
    ...unified,
    label: "NOVA unified",
    compressMs: runs.reduce((s, r) => s + r.compressMs, 0),
  };

  const header = inspectArchive(compressWith(new Uint8Array(0), { method: 0 })).headerBytes;
  return {
    ...meta,
    originalSize: data.length,
    family: analysis.family,
    headerBytes: header,
    v01,
    v02Balanced,
    v02Max,
    unified,
    refGzip: ref.gzip,
    refBrotli: ref.brotli,
    lossless: runs.every((r) => r.lossless),
    bestSize: unified.size,
    rssMb: typeof process !== "undefined" ? process.memoryUsage().rss / 1048576 : 0,
  };
}

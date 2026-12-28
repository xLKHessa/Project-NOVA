/**
 * NOVA archive container + unified engine (stages 5-7).
 *
 * Layout (all integers are NOVA varints unless noted):
 *   "NOVA"            4 bytes magic
 *   version           1 byte  (currently 1)
 *   method            1 byte  0 = stored, 1 = NOVA-LZ (v0.1), 2 = NOVA-CM (v0.2)
 *   flags             1 byte  bit0 = filename present, bits1-2 = structural transform id
 *   originalLength    varint
 *   crc32(original)   u32 LE
 *   [nameLength, name bytes]  if flags.bit0
 *   [profile, tableBits, stride]  if method == 2 (stride 1..255, meaningful for the record profile)
 *   headerCrc         u32 LE  CRC32 of every header byte before it
 *   payload           rest of file
 */
import { analyze, type Analysis } from "./analyzer";
import { CM_PROFILES, chooseTableBits, cmDecode, cmEncode } from "./cm";
import { LZ_FAST, LZ_MAX, LZ_NORMAL, lzCompress, lzDecompress, type LzOptions } from "./lz";
import { TRANSFORM_NONE, TRANSFORM_X86, applyTransform, invertTransform, transformName } from "./transform";
import { ByteReader, ByteWriter, NovaError, crc32 } from "./util";

export const NOVA_MAGIC = [0x4e, 0x4f, 0x56, 0x41];
export const NOVA_FORMAT_VERSION = 1;
export const MAX_ORIGINAL = 1 << 30;

export const METHOD_STORED = 0;
export const METHOD_LZ = 1;
export const METHOD_CM = 2;

export type Level = "fast" | "balanced" | "max";

export interface Spec {
  method: number;
  /** CM profile id (method 2) */
  profile?: number;
  /** record width for profile 3 */
  stride?: number;
  lz?: LzOptions;
  transform?: number;
}

export interface Candidate {
  label: string;
  method: number;
  transform: number;
  size: number;
  ms: number;
}

export interface CompressEvent {
  /** index into NOVA_STAGES */
  stage: number;
  message: string;
  fraction?: number;
}

export const NOVA_STAGES = [
  "File Analyzer",
  "Pattern Miner",
  "Predictive Model",
  "Structural Transform",
  "Adaptive Entropy Encoder",
  "Recursive Optimization",
  "NOVA Archive",
];

export interface CompressOptions {
  level?: Level;
  name?: string;
  /** decode the result and compare byte-for-byte before returning (default true) */
  verify?: boolean;
  onEvent?: (e: CompressEvent) => void;
}

export interface CompressReport {
  analysis: Analysis;
  level: Level;
  candidates: Candidate[];
  chosen: string;
  originalSize: number;
  archiveSize: number;
  /** 1 - archive/original, may be negative only by header overhead (never, due to stored fallback + header) */
  reduction: number;
  meetsTarget: boolean;
  verified: boolean | null;
  headerBytes: number;
  totalMs: number;
  verifyMs: number;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------
export interface ArchiveInfo {
  version: number;
  method: number;
  methodName: string;
  transform: number;
  originalLength: number;
  crc: number;
  name: string | null;
  profile: number | null;
  tableBits: number | null;
  stride: number;
  headerBytes: number;
  payloadBytes: number;
  total: number;
}

function methodName(m: number, profile: number | null) {
  if (m === METHOD_STORED) return "stored";
  if (m === METHOD_LZ) return "NOVA-LZ v0.1";
  if (m === METHOD_CM) return `NOVA-CM v0.2 (${profile ? CM_PROFILES[profile]?.name ?? profile : "?"})`;
  return "unknown";
}

function writeArchive(data: Uint8Array, crc: number, payload: Uint8Array, method: number, transform: number, name: string | undefined, profile = 0, bits = 0, stride = 1): Uint8Array {
  const w = new ByteWriter(payload.length + 64);
  for (const b of NOVA_MAGIC) w.byte(b);
  w.byte(NOVA_FORMAT_VERSION);
  w.byte(method);
  const nameBytes = name ? new TextEncoder().encode(name).subarray(0, 1024) : null;
  w.byte((nameBytes ? 1 : 0) | (transform << 1));
  w.varint(data.length);
  w.u32(crc);
  if (nameBytes) {
    w.varint(nameBytes.length);
    w.bytes(nameBytes);
  }
  if (method === METHOD_CM) {
    w.byte(profile);
    w.byte(bits);
    w.byte(stride);
  }
  const hcrc = crc32(w.buf.subarray(0, w.pos));
  w.u32(hcrc);
  w.bytes(payload);
  return w.result();
}

export function inspectArchive(archive: Uint8Array): ArchiveInfo {
  const r = new ByteReader(archive);
  for (const b of NOVA_MAGIC) if (r.byte() !== b) throw new NovaError("Not a NOVA archive (bad magic)");
  const version = r.byte();
  if (version !== NOVA_FORMAT_VERSION) throw new NovaError(`Unsupported NOVA format version ${version}`);
  const method = r.byte();
  const flags = r.byte();
  const transform = (flags >> 1) & 3;
  const originalLength = r.varint();
  if (originalLength > MAX_ORIGINAL) throw new NovaError("Declared size exceeds supported maximum");
  const crc = r.u32();
  let name: string | null = null;
  if (flags & 1) {
    const l = r.varint();
    name = new TextDecoder().decode(r.bytes(l));
  }
  let profile: number | null = null;
  let tableBits: number | null = null;
  let stride = 1;
  if (method === METHOD_CM) {
    profile = r.byte();
    tableBits = r.byte();
    stride = r.byte();
  }
  const hEnd = r.pos;
  const hcrc = r.u32();
  if (crc32(archive.subarray(0, hEnd)) !== hcrc) throw new NovaError("Header checksum mismatch - archive is damaged");
  return {
    version, method, methodName: methodName(method, profile), transform, originalLength, crc, name, profile, tableBits, stride,
    headerBytes: r.pos, payloadBytes: archive.length - r.pos, total: archive.length,
  };
}

// ---------------------------------------------------------------------------
// Single-strategy compression (used by the optimizer and by the benchmark)
// ---------------------------------------------------------------------------
export function compressWith(data: Uint8Array, spec: Spec, name?: string, onProgress?: (f: number) => void): Uint8Array {
  const crc = crc32(data);
  const transform = spec.transform ?? TRANSFORM_NONE;
  let payload: Uint8Array | null = null;
  let method = spec.method;
  let profile = 0;
  let bits = 0;
  const stride = Math.min(255, Math.max(1, spec.stride ?? 1));
  if (data.length > 0 && method !== METHOD_STORED) {
    const input = applyTransform(transform, data);
    if (method === METHOD_LZ) payload = lzCompress(input, spec.lz ?? LZ_NORMAL);
    else if (method === METHOD_CM) {
      profile = spec.profile ?? 2;
      bits = chooseTableBits(input.length);
      payload = cmEncode(input, profile, bits, onProgress, stride);
    }
  }
  let t = transform;
  if (!payload || payload.length >= data.length) {
    payload = data;
    method = METHOD_STORED;
    t = TRANSFORM_NONE;
  }
  return writeArchive(data, crc, payload, method, t, name, profile, bits, stride);
}

export function decompress(archive: Uint8Array, onProgress?: (f: number) => void): { data: Uint8Array; info: ArchiveInfo } {
  const info = inspectArchive(archive);
  const payload = archive.subarray(info.headerBytes);
  let data: Uint8Array;
  if (info.method === METHOD_STORED) {
    if (payload.length !== info.originalLength) throw new NovaError("Stored payload has wrong length");
    data = payload.slice();
  } else if (info.method === METHOD_LZ) {
    data = invertTransform(info.transform, lzDecompress(payload, info.originalLength));
  } else if (info.method === METHOD_CM) {
    if (!info.profile || !CM_PROFILES[info.profile]) throw new NovaError("Unknown prediction profile");
    const bits = info.tableBits ?? 0;
    if (bits < 16 || bits > 24) throw new NovaError("Invalid model table size");
    data = invertTransform(info.transform, cmDecode(payload, info.originalLength, info.profile, bits, onProgress, Math.max(1, info.stride)));
  } else throw new NovaError(`Unknown compression method ${info.method}`);
  if (data.length !== info.originalLength) throw new NovaError("Reconstructed length mismatch");
  if (crc32(data) !== info.crc) throw new NovaError("CRC32 mismatch - reconstructed data does not match the original");
  return { data, info };
}

// ---------------------------------------------------------------------------
// Unified engine: analyze -> mine -> predict/transform -> encode -> optimize -> archive
// ---------------------------------------------------------------------------
function specLabel(s: Spec): string {
  const t = s.transform ? ` + ${transformName(s.transform)}` : "";
  if (s.method === METHOD_STORED) return "stored";
  if (s.method === METHOD_LZ) return `NOVA-LZ v0.1${t}`;
  return `NOVA-CM v0.2 (${CM_PROFILES[s.profile ?? 2].name}${s.stride ? ", stride " + s.stride : ""})${t}`;
}

/**
 * Recursive optimization for structured binary: if the analyzer found a plausible record width,
 * trial-encode a 48 KB sample with and without the record contexts and keep them only if they help.
 */
export function strideSpec(data: Uint8Array, a: Analysis): Spec | null {
  if (!a.stride || a.size < 4096 || a.compressibility === "none") return null;
  const sample = data.subarray(0, Math.min(data.length, 48 * 1024));
  const bits = chooseTableBits(sample.length);
  const plain = cmEncode(sample, 2, bits).length;
  const rec = cmEncode(sample, 3, bits, undefined, a.stride).length;
  return rec < plain * 0.99 ? { method: METHOD_CM, profile: 3, stride: a.stride } : null;
}

export function planStrategies(data: Uint8Array, a: Analysis, level: Level): Spec[] {
  const n = a.size;
  const specs: Spec[] = [];
  if (n === 0) return specs;
  if (level === "fast") {
    specs.push({ method: METHOD_LZ, lz: LZ_FAST });
    return specs;
  }
  const lz = level === "max" ? LZ_MAX : LZ_NORMAL;
  specs.push({ method: METHOD_LZ, lz });
  if (a.compressibility === "none" && n > 4096) return specs; // do not burn CPU on random-looking data
  const cmProfile = level === "max" ? (n <= 96 << 20 ? 2 : 1) : 1;
  if (n <= 256 << 20) {
    const st = level === "max" && n <= 96 << 20 ? strideSpec(data, a) : null;
    if (st) specs.push(st);
    specs.push({ method: METHOD_CM, profile: cmProfile });
    if (a.family === "executable" || a.x86Calls > a.sampled / 300) {
      specs.push({ method: METHOD_CM, profile: cmProfile, transform: TRANSFORM_X86 });
    }
  }
  return specs;
}

export function compress(data: Uint8Array, opts: CompressOptions = {}): { archive: Uint8Array; report: CompressReport } {
  const level = opts.level ?? "max";
  const emit = (stage: number, message: string, fraction?: number) => opts.onEvent?.({ stage, message, fraction });
  const t0 = now();

  emit(0, "Analyzing structure and entropy");
  const analysis = analyze(data);
  emit(0, `${analysis.detail} - ${analysis.compressibility} compressibility`, 1);
  emit(1, `${analysis.patterns.length} dominant repeated patterns mined`, 1);

  const specs = planStrategies(data, analysis, level);
  const candidates: Candidate[] = [];
  let best: Uint8Array | null = null;
  let bestLabel = "stored";

  const stored = compressWith(data, { method: METHOD_STORED }, opts.name);
  best = stored;
  candidates.push({ label: "stored", method: METHOD_STORED, transform: 0, size: stored.length, ms: 0 });

  specs.forEach((spec, i) => {
    const label = specLabel(spec);
    const isCm = spec.method === METHOD_CM;
    if (spec.transform) emit(3, `Normalising x86 branch targets`);
    emit(isCm ? 2 : 4, `Trial ${i + 1}/${specs.length}: ${label}`, 0);
    const ts = now();
    const out = compressWith(data, spec, opts.name, isCm ? (f) => emit(4, `Trial ${i + 1}/${specs.length}: ${label}`, f) : undefined);
    const ms = now() - ts;
    // report the real method after the stored fallback
    const info = inspectArchive(out);
    candidates.push({ label, method: info.method, transform: info.transform, size: out.length, ms });
    if (out.length < best!.length) {
      best = out;
      bestLabel = label;
    }
  });
  emit(2, "Predictive model trained and applied", 1);
  emit(3, "Structural transforms evaluated", 1);
  emit(4, "Range coding complete", 1);
  emit(5, `Retained smallest valid result: ${bestLabel}`, 1);

  const info = inspectArchive(best);
  emit(6, `Archive written (${info.headerBytes} byte header, CRC32 sealed)`, 1);

  let verified: boolean | null = null;
  let verifyMs = 0;
  if (opts.verify !== false) {
    const tv = now();
    emit(6, "Verifying byte-for-byte reconstruction", 0);
    try {
      const { data: back } = decompress(best);
      verified = back.length === data.length;
      if (verified) for (let i = 0; i < data.length; i++) if (back[i] !== data[i]) { verified = false; break; }
    } catch {
      verified = false;
    }
    verifyMs = now() - tv;
    if (!verified) {
      // Never ship an archive that fails verification: fall back to stored.
      best = stored;
      bestLabel = "stored (verification fallback)";
    }
    emit(6, verified ? "Lossless reconstruction verified" : "Verification failed - stored fallback used", 1);
  }

  const reduction = data.length === 0 ? 0 : 1 - best.length / data.length;
  return {
    archive: best,
    report: {
      analysis, level, candidates, chosen: bestLabel, originalSize: data.length, archiveSize: best.length, reduction,
      meetsTarget: reduction >= 0.75, verified, headerBytes: info.headerBytes, totalMs: now() - t0, verifyMs,
    },
  };
}

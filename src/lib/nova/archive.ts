/**
 * NOVA archive container + unified engine, v0.3.
 *
 * Layout (integers are NOVA varints unless noted):
 *   "NOVA"            4 bytes magic
 *   version           1 byte  (1 = v0.1/v0.2 archives, still readable; 2 = v0.3)
 *   method            1 byte  0 stored, 1 NOVA-LZ, 2 NOVA-CM, 3 NOVA-LZR, 4 NOVA-JPEG
 *   flags             1 byte  bit0 = filename present, bits1-4 = structural transform id (v1: bits1-2)
 *   originalLength    varint
 *   crc32(original)   u32 LE
 *   [nameLength, name]            if flags.bit0
 *   [profile, tableBits]          if method == CM
 *      v1: [stride:u8]
 *      v2: [stride:varint, bpp:u8, offset:varint, frame:varint]   (media geometry)
 *   headerCrc         u32 LE   CRC32 of every header byte before it
 *   payload           rest of file
 *
 * v0.3 levels are genuinely different engines:
 *   fast     LZR (shallow match search)                     - MB/s speeds
 *   balanced LZR (lazy, deep) + light context-mixing model  - best of both, bounded time
 *   max      LZR (exhaustive) + full context-mixing model, strategy chosen by sample trials
 */
import { analyze, type Analysis } from "./analyzer";
import { CM_PROFILES, chooseTableBits, cmDecode, cmEncode, type MediaParams } from "./cm";
import { detectPcm, waveDecode, waveEncode } from "./audio";
import { detectRaster, pixDecode, pixEncode } from "./image";
import { jpegDecode, jpegEncode } from "./jpeg";
import { jpegxDecode, jpegxEncode } from "./jpegx";
import { looksLikeContainer, precompDecode, precompEncode, type Inner } from "./precomp";
import { LZ_NORMAL, lzCompress, lzDecompress, type LzOptions } from "./lz";
import { LZR_FAST, LZR_MAX, LZR_NORMAL, lzrDecode, lzrEncode, type LzrOptions } from "./lzr";
import { TRANSFORM_NONE, TRANSFORM_X86, applyTransform, invertTransform, transformName } from "./transform";
import { ByteReader, ByteWriter, NovaError, bytesEqual, crc32 } from "./util";

export const NOVA_VERSION = "0.4.0";
export const NOVA_MAGIC = [0x4e, 0x4f, 0x56, 0x41];
export const NOVA_FORMAT_VERSION = 2;
export const MAX_ORIGINAL = 1 << 30;

export const METHOD_STORED = 0;
export const METHOD_LZ = 1;
export const METHOD_CM = 2;
export const METHOD_LZR = 3;
export const METHOD_JPEG = 4;
export const METHOD_PIX = 5;
export const METHOD_WAVE = 6;
export const METHOD_PRECOMP = 7;
export const METHOD_JPEGX = 8;
/** format version byte of a multi-file .nova archive (see batch.ts) */
export const NOVA_BUNDLE_FORMAT = 3;

export type Level = "fast" | "balanced" | "max";

export interface Spec {
  method: number;
  /** CM profile id (method 2) */
  profile?: number;
  /** record / row width for the record and media profiles */
  stride?: number;
  /** pixel / sample geometry for the media profiles */
  media?: MediaParams;
  lz?: LzOptions;
  lzr?: LzrOptions;
  transform?: number;
  /** level used for data nested inside containers, and the quicker image model */
  level?: Level;
  /** container nesting depth */
  depth?: number;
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
  /** internal: container nesting depth */
  depth?: number;
}

export interface CompressReport {
  version: string;
  analysis: Analysis;
  level: Level;
  candidates: Candidate[];
  chosen: string;
  originalSize: number;
  archiveSize: number;
  reduction: number;
  meetsTarget: boolean;
  verified: boolean | null;
  headerBytes: number;
  totalMs: number;
  verifyMs: number;
  /** MB/s of input over the whole compression (excluding verification) */
  speedMBs: number;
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
  media: MediaParams | null;
  headerBytes: number;
  payloadBytes: number;
  total: number;
}

function methodName(m: number, profile: number | null, version: number) {
  if (m === METHOD_STORED) return "stored";
  if (m === METHOD_LZ) return "NOVA-LZ v0.1";
  if (m === METHOD_LZR) return "NOVA-LZR v0.3";
  if (m === METHOD_JPEG) return "NOVA-JPEG v0.3 (lossless recompression)";
  if (m === METHOD_PIX) return "NOVA-PIX v0.4 (image / video)";
  if (m === METHOD_WAVE) return "NOVA-WAVE v0.4 (audio)";
  if (m === METHOD_PRECOMP) return "NOVA-REFLATE v0.4 (container recompression)";
  if (m === METHOD_JPEGX) return "NOVA-JPEG v0.4 (lossless recompression)";
  if (m === METHOD_CM) return `NOVA-CM v${version >= 2 ? "0.3" : "0.2"} (${profile ? CM_PROFILES[profile]?.name ?? profile : "?"})`;
  return "unknown";
}

function writeArchive(
  data: Uint8Array,
  crc: number,
  payload: Uint8Array,
  method: number,
  transform: number,
  name: string | undefined,
  cm?: { profile: number; bits: number; stride: number; media: MediaParams },
): Uint8Array {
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
  if (method === METHOD_CM && cm) {
    w.byte(cm.profile);
    w.byte(cm.bits);
    w.varint(cm.stride);
    w.byte(cm.media.bpp);
    w.varint(cm.media.offset);
    w.varint(cm.media.frame);
  }
  w.u32(crc32(w.buf.subarray(0, w.pos)));
  w.bytes(payload);
  return w.result();
}

export function inspectArchive(archive: Uint8Array): ArchiveInfo {
  const r = new ByteReader(archive);
  for (const b of NOVA_MAGIC) if (r.byte() !== b) throw new NovaError("Not a NOVA archive (bad magic)");
  const version = r.byte();
  if (version === NOVA_BUNDLE_FORMAT) throw new NovaError("This is a multi-file .nova archive");
  if (version !== 1 && version !== 2) throw new NovaError(`Unsupported NOVA format version ${version}`);
  const method = r.byte();
  const flags = r.byte();
  const transform = version === 1 ? (flags >> 1) & 3 : (flags >> 1) & 15;
  const originalLength = r.varint();
  if (originalLength > MAX_ORIGINAL) throw new NovaError("Declared size exceeds supported maximum");
  const crc = r.u32();
  let name: string | null = null;
  if (flags & 1) name = new TextDecoder().decode(r.bytes(r.varint()));
  let profile: number | null = null;
  let tableBits: number | null = null;
  let stride = 1;
  let media: MediaParams | null = null;
  if (method === METHOD_CM) {
    profile = r.byte();
    tableBits = r.byte();
    if (version === 1) stride = r.byte();
    else {
      stride = r.varint();
      media = { bpp: r.byte(), offset: r.varint(), frame: r.varint() };
    }
  }
  const hEnd = r.pos;
  if (crc32(archive.subarray(0, hEnd)) !== r.u32()) throw new NovaError("Header checksum mismatch - archive is damaged");
  return {
    version, method, methodName: methodName(method, profile, version), transform, originalLength, crc, name, profile, tableBits,
    stride, media, headerBytes: r.pos, payloadBytes: archive.length - r.pos, total: archive.length,
  };
}

// ---------------------------------------------------------------------------
// Single-strategy compression
// ---------------------------------------------------------------------------
const NO_MEDIA: MediaParams = { bpp: 1, offset: 0, frame: 0 };

/** Engine used for the data hidden inside containers. */
function innerEngine(level: Level, depth: number, onProgress?: (f: number) => void): Inner {
  return {
    lite: level === "fast",
    pack: (d) => compress(d, { level, verify: false, depth: depth + 1 }).archive,
    unpack: (a) => decompress(a, onProgress, depth + 1).data,
  };
}

export function compressWith(data: Uint8Array, spec: Spec, name?: string, onProgress?: (f: number) => void): Uint8Array {
  const crc = crc32(data);
  const transform = spec.transform ?? TRANSFORM_NONE;
  let payload: Uint8Array | null = null;
  let method = spec.method;
  let cm: { profile: number; bits: number; stride: number; media: MediaParams } | undefined;
  if (data.length > 0 && method !== METHOD_STORED) {
    const level = spec.level ?? "max";
    if (method === METHOD_JPEG) {
      payload = jpegEncode(data);
    } else if (method === METHOD_JPEGX) {
      payload = jpegxEncode(data, onProgress);
    } else if (method === METHOD_PIX) {
      const layout = detectRaster(data);
      if (layout) payload = pixEncode(data, layout, level === "fast", onProgress);
    } else if (method === METHOD_WAVE) {
      const layout = detectPcm(data);
      if (layout) payload = waveEncode(data, layout, onProgress);
    } else if (method === METHOD_PRECOMP) {
      payload = precompEncode(data, innerEngine(level, spec.depth ?? 0));
    } else {
      const input = applyTransform(transform, data);
      if (method === METHOD_LZ) payload = lzCompress(input, spec.lz ?? LZ_NORMAL);
      else if (method === METHOD_LZR) payload = lzrEncode(input, spec.lzr ?? LZR_NORMAL);
      else if (method === METHOD_CM) {
        const profile = spec.profile ?? 2;
        const bits = chooseTableBits(input.length);
        const stride = Math.max(1, Math.min(1 << 24, Math.floor(spec.stride ?? 1)));
        const media = spec.media ?? NO_MEDIA;
        payload = cmEncode(input, profile, bits, onProgress, stride, media);
        cm = { profile, bits, stride, media };
      }
    }
  }
  let t = transform;
  if (!payload || payload.length >= data.length) {
    payload = data;
    method = METHOD_STORED;
    t = TRANSFORM_NONE;
    cm = undefined;
  }
  return writeArchive(data, crc, payload, method, method === METHOD_LZ || method === METHOD_LZR || method === METHOD_CM ? t : 0, name, cm);
}

export function decompress(archive: Uint8Array, onProgress?: (f: number) => void, depth = 0): { data: Uint8Array; info: ArchiveInfo } {
  if (depth > 6) throw new NovaError("Archive is nested too deeply");
  const info = inspectArchive(archive);
  const payload = archive.subarray(info.headerBytes);
  let data: Uint8Array;
  switch (info.method) {
    case METHOD_STORED:
      if (payload.length !== info.originalLength) throw new NovaError("Stored payload has wrong length");
      data = payload.slice();
      break;
    case METHOD_LZ:
      data = invertTransform(info.transform, lzDecompress(payload, info.originalLength));
      break;
    case METHOD_LZR:
      data = invertTransform(info.transform, lzrDecode(payload, info.originalLength));
      break;
    case METHOD_JPEG:
      data = jpegDecode(payload, info.originalLength);
      break;
    case METHOD_JPEGX:
      data = jpegxDecode(payload, info.originalLength, onProgress);
      break;
    case METHOD_PIX:
      data = pixDecode(payload, info.originalLength, onProgress);
      break;
    case METHOD_WAVE:
      data = waveDecode(payload, info.originalLength, onProgress);
      break;
    case METHOD_PRECOMP:
      data = precompDecode(payload, info.originalLength, innerEngine("max", depth, onProgress));
      break;
    case METHOD_CM: {
      if (!info.profile || !CM_PROFILES[info.profile]) throw new NovaError("Unknown prediction profile");
      const bits = info.tableBits ?? 0;
      if (bits < 16 || bits > 24) throw new NovaError("Invalid model table size");
      data = invertTransform(
        info.transform,
        cmDecode(payload, info.originalLength, info.profile, bits, onProgress, Math.max(1, info.stride), info.media ?? undefined, info.version === 1),
      );
      break;
    }
    default:
      throw new NovaError(`Unknown compression method ${info.method}`);
  }
  if (data.length !== info.originalLength) throw new NovaError("Reconstructed length mismatch");
  if (crc32(data) !== info.crc) throw new NovaError("CRC32 mismatch - reconstructed data does not match the original");
  return { data, info };
}

// ---------------------------------------------------------------------------
// Strategy planning
// ---------------------------------------------------------------------------
function specLabel(s: Spec): string {
  const t = s.transform ? ` + ${transformName(s.transform)}` : "";
  if (s.method === METHOD_STORED) return "stored";
  if (s.method === METHOD_LZ) return `NOVA-LZ v0.1${t}`;
  if (s.method === METHOD_LZR) {
    const o = s.lzr;
    return `NOVA-LZR v0.3 (${o === LZR_FAST ? "fast" : o === LZR_MAX ? "max" : "normal"})${t}`;
  }
  if (s.method === METHOD_PIX && s.level === "fast") return "NOVA-PIX v0.4 lite (image / video)";
  if (s.method === METHOD_JPEG || s.method === METHOD_JPEGX || s.method === METHOD_PIX || s.method === METHOD_WAVE || s.method === METHOD_PRECOMP) return methodName(s.method, null, 2);
  const st = s.profile === 3 || s.profile === 4 || s.profile === 5 ? `, stride ${s.stride}` : "";
  return `NOVA-CM v0.3 (${CM_PROFILES[s.profile ?? 2].name}${st})${t}`;
}

const SAMPLE_BYTES = 64 * 1024;

function takeSample(data: Uint8Array, align: number): Uint8Array {
  if (data.length <= 96 * 1024) return data;
  const start = Math.floor(data.length / 3 / align) * align;
  return data.subarray(start, start + SAMPLE_BYTES);
}

/** Pick the strongest context-mixing spec by trial-encoding a small sample (not the whole file). */
export function chooseCmSpec(data: Uint8Array, a: Analysis): Spec {
  const n = data.length;
  const media = a.media;
  if (media) {
    const params: MediaParams = { bpp: media.bpp, offset: media.offset, frame: media.frame };
    return { method: METHOD_CM, profile: 4, stride: media.stride, media: params };
  }
  const cands: Spec[] = [{ method: METHOD_CM, profile: 2 }];
  if (a.stride && a.size >= 4096) cands.push({ method: METHOD_CM, profile: 3, stride: a.stride });
  if (a.family === "executable" || a.x86Calls > a.sampled / 300) cands.push({ method: METHOD_CM, profile: 2, transform: TRANSFORM_X86 });
  if (cands.length === 1) return cands[0];
  const sample = takeSample(data, Math.max(1, a.stride || 1));
  const bits = chooseTableBits(sample.length);
  let best = cands[0];
  let bestSize = Infinity;
  for (const c of cands) {
    const input = applyTransform(c.transform ?? 0, sample);
    const size = cmEncode(input, c.profile!, bits, undefined, c.stride ?? 1).length;
    // the specialised models must win by a margin, otherwise keep the simple one
    const adj = c === cands[0] ? size : size * 1.01;
    if (adj < bestSize) {
      bestSize = adj;
      best = c;
    }
  }
  void n;
  return best;
}

export function planStrategies(data: Uint8Array, a: Analysis, level: Level, depth = 0): Spec[] {
  const n = a.size;
  if (n === 0) return [];

  const lzr = level === "fast" ? LZR_FAST : level === "balanced" ? LZR_NORMAL : LZR_MAX;
  const specs: Spec[] = [{ method: METHOD_LZR, lzr }];
  // dedicated engines for media and containers
  // tiny files cannot train the richer v0.4 models, so the compact older ones also compete there
  const small = data.length < 96 * 1024;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return [{ method: METHOD_JPEGX }, ...(small ? [{ method: METHOD_JPEG }] : []), { method: METHOD_LZR, lzr: LZR_FAST }];
  const engine = detectRaster(data) ? METHOD_PIX : detectPcm(data) ? METHOD_WAVE : depth < 2 && looksLikeContainer(data) ? METHOD_PRECOMP : 0;
  if (engine) {
    const list: Spec[] = [{ method: METHOD_LZR, lzr: level === "max" ? LZR_NORMAL : LZR_FAST }, { method: engine, level, depth }];
    if (small && level === "max" && a.media && engine !== METHOD_PRECOMP) list.push(chooseCmSpec(data, a));
    return list;
  }
  if (a.compressibility === "none" && !a.media && n > 4096) {
    // do not burn CPU on random-looking data: confirm with a cheap probe of a middle sample
    if (n > 96 * 1024) {
      const sample = takeSample(data, 1);
      if (lzrEncode(sample, LZR_FAST).length >= sample.length * 0.995) return [];
    }
    return level === "fast" ? specs : [specs[0]];
  }
  if (level === "fast") return specs;

  if (level === "balanced") {
    if (n <= 8 << 20) {
      if (a.media) {
        const m = a.media;
        specs.push({ method: METHOD_CM, profile: 5, stride: m.stride, media: { bpp: m.bpp, offset: m.offset, frame: m.frame } });
      } else specs.push({ method: METHOD_CM, profile: 1 });
    }
    return specs;
  }

  // max
  if (n <= 48 << 20) specs.push(chooseCmSpec(data, a));
  else if (n <= 160 << 20) specs.push({ method: METHOD_CM, profile: 1 });
  return specs;
}

// ---------------------------------------------------------------------------
// Unified engine
// ---------------------------------------------------------------------------
export function compress(data: Uint8Array, opts: CompressOptions = {}): { archive: Uint8Array; report: CompressReport } {
  const level = opts.level ?? "max";
  const emit = (stage: number, message: string, fraction?: number) => opts.onEvent?.({ stage, message, fraction });
  const t0 = now();

  emit(0, "Analyzing structure and entropy");
  const analysis = analyze(data);
  emit(0, `${analysis.detail} - ${analysis.compressibility} compressibility`, 1);
  emit(1, `${analysis.patterns.length} dominant repeated patterns mined`, 1);

  const specs = planStrategies(data, analysis, level, opts.depth ?? 0);
  const candidates: Candidate[] = [];

  const stored = compressWith(data, { method: METHOD_STORED }, opts.name);
  let best = stored;
  let bestLabel = "stored";
  candidates.push({ label: "stored", method: METHOD_STORED, transform: 0, size: stored.length, ms: 0 });

  specs.forEach((spec, i) => {
    const label = specLabel(spec);
    const isCm = spec.method === METHOD_CM;
    const slow = spec.method !== METHOD_LZR && spec.method !== METHOD_LZ;
    // Early-out: when the fast engine already left almost nothing, the slow model cannot pay for itself.
    if (slow && data.length > 64 * 1024 && best.length < data.length * (level === "max" ? 0.002 : 0.01)) {
      emit(5, `Context mixing skipped: ${label} cannot improve a ${(100 * (1 - best.length / data.length)).toFixed(2)}% reduction meaningfully`, 1);
      return;
    }
    if (spec.transform) emit(3, "Normalising x86 branch targets");
    emit(slow ? 2 : 4, `Trial ${i + 1}/${specs.length}: ${label}`, 0);
    const ts = now();
    const out = compressWith(data, spec, opts.name, slow ? (f) => emit(4, `Trial ${i + 1}/${specs.length}: ${label}`, f) : undefined);
    const ms = now() - ts;
    const info = inspectArchive(out);
    candidates.push({ label, method: info.method, transform: info.transform, size: out.length, ms });
    if (out.length < best.length) {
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
  const compressMs = now() - t0;

  let verified: boolean | null = null;
  let verifyMs = 0;
  if (opts.verify !== false) {
    const tv = now();
    emit(6, "Verifying byte-for-byte reconstruction", 0);
    try {
      verified = bytesEqual(decompress(best).data, data);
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
      version: NOVA_VERSION, analysis, level, candidates, chosen: bestLabel, originalSize: data.length, archiveSize: best.length,
      reduction, meetsTarget: reduction >= 0.75, verified, headerBytes: info.headerBytes, totalMs: now() - t0, verifyMs,
      speedMBs: compressMs > 0 ? data.length / 1048576 / (compressMs / 1000) : 0,
    },
  };
}

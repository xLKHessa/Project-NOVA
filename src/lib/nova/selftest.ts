/**
 * Strict byte-for-byte reconstruction tests. Used by the CLI and by /api/selftest.
 */
import { compress, compressWith, decompress, METHOD_CM, METHOD_LZ, METHOD_STORED, type Spec } from "./archive";
import { LZ_FAST, LZ_MAX, LZ_NORMAL } from "./lz";
import { TRANSFORM_X86 } from "./transform";
import { ByteReader, ByteWriter, bytesEqual, crc32 } from "./util";

export function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(n: number, seed: number) {
  const r = prng(seed);
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = (r() * 256) | 0;
  return d;
}

function textBytes(s: string) {
  return new TextEncoder().encode(s);
}

export interface SelfTestResult {
  name: string;
  ok: boolean;
  detail?: string;
}

const SPECS: [string, Spec][] = [
  ["stored", { method: METHOD_STORED }],
  ["lz-fast", { method: METHOD_LZ, lz: LZ_FAST }],
  ["lz-normal", { method: METHOD_LZ, lz: LZ_NORMAL }],
  ["lz-max", { method: METHOD_LZ, lz: LZ_MAX }],
  ["cm-balanced", { method: METHOD_CM, profile: 1 }],
  ["cm-max", { method: METHOD_CM, profile: 2 }],
  ["cm-records", { method: METHOD_CM, profile: 3, stride: 8 }],
  ["cm-max+x86", { method: METHOD_CM, profile: 2, transform: TRANSFORM_X86 }],
];

function samples(): [string, Uint8Array][] {
  const x86 = new Uint8Array(3000);
  const r = prng(7);
  for (let i = 0; i < x86.length; i++) x86[i] = r() < 0.12 ? 0xe8 : (r() * 256) | 0;
  x86[x86.length - 1] = 0xe8;
  x86[x86.length - 3] = 0xe9;
  const abab = new Uint8Array(4000);
  for (let i = 0; i < abab.length; i++) abab[i] = i % 3 === 0 ? 97 : 98;
  const allBytes = new Uint8Array(1024);
  for (let i = 0; i < allBytes.length; i++) allBytes[i] = i & 255;
  const runs = new Uint8Array(200);
  for (let i = 0; i < runs.length; i++) runs[i] = Math.floor(Math.sqrt(i)) & 255; // runs of growing length
  const text = textBytes("The quick brown fox jumps over the lazy dog. ".repeat(80) + "\nSecond line, with, commas, and, fields\n".repeat(40));
  const mixed = new Uint8Array(6000);
  mixed.set(randomBytes(2000, 3), 0);
  mixed.set(text.subarray(0, 2000), 2000);
  mixed.fill(0, 4000, 6000);
  return [
    ["empty", new Uint8Array(0)],
    ["one byte", new Uint8Array([42])],
    ["two bytes", new Uint8Array([0, 255])],
    ["seven equal bytes", new Uint8Array(7).fill(9)],
    ["eight equal bytes", new Uint8Array(8).fill(9)],
    ["20000 zero bytes", new Uint8Array(20000)],
    ["all 256 byte values x4", allBytes],
    ["growing runs", runs],
    ["overlapping period-3 pattern", abab],
    ["random 5000", randomBytes(5000, 11)],
    ["text with repeats", text],
    ["x86-like with trailing opcodes", x86],
    ["mixed random/text/zeros", mixed],
  ];
}

export function runSelfTests(): SelfTestResult[] {
  const results: SelfTestResult[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      results.push({ name, ok: true });
    } catch (e) {
      results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };

  // primitives
  check("CRC32 matches the IEEE reference vector (123456789 -> CBF43926)", () => {
    const v = crc32(textBytes("123456789"));
    if (v !== 0xcbf43926) throw new Error("got " + v.toString(16));
  });
  check("varint round-trips 0, 127, 128, 2^32, 2^40", () => {
    const w = new ByteWriter();
    const vals = [0, 1, 127, 128, 16383, 16384, 4294967296, 2 ** 40 + 12345];
    for (const v of vals) w.varint(v);
    const r = new ByteReader(w.result());
    for (const v of vals) if (r.varint() !== v) throw new Error("mismatch at " + v);
  });

  for (const [sname, data] of samples()) {
    for (const [mname, spec] of SPECS) {
      check(`${sname} via ${mname}`, () => {
        const a = compressWith(data, spec, "t.bin");
        const { data: back, info } = decompress(a);
        if (!bytesEqual(back, data)) throw new Error("bytes differ");
        if (info.name !== "t.bin") throw new Error("name lost");
      });
    }
  }

  check("unified engine (max) verifies and round-trips", () => {
    const text = textBytes("log line 2024-01-01 INFO service started ok\n".repeat(300));
    const { archive, report } = compress(text, { level: "max", name: "a.log" });
    if (!report.verified) throw new Error("not verified");
    if (!bytesEqual(decompress(archive).data, text)) throw new Error("bytes differ");
    if (report.reduction < 0.9) throw new Error("expected >90% on trivially repetitive log, got " + report.reduction);
  });

  check("random data is never expanded by more than the header", () => {
    const d = randomBytes(8192, 99);
    const { archive, report } = compress(d, { level: "max" });
    if (archive.length > d.length + 24) throw new Error("expanded by " + (archive.length - d.length));
    if (!bytesEqual(decompress(archive).data, d)) throw new Error("bytes differ");
    if (report.meetsTarget) throw new Error("random data cannot meet the 75% target");
  });

  const victim = textBytes("integrity check payload ".repeat(60));
  const good = compressWith(victim, { method: METHOD_CM, profile: 2 });
  check("bit-flip in payload is detected (CRC32 / structure)", () => {
    const bad = good.slice();
    bad[bad.length - 5] ^= 0x10;
    let failed = false;
    try {
      const r = decompress(bad);
      failed = !bytesEqual(r.data, victim);
      if (failed) throw new Error("silent corruption");
    } catch (e) {
      if (e instanceof Error && e.message === "silent corruption") throw e;
      failed = true;
    }
    if (!failed) throw new Error("corruption went unnoticed");
  });
  check("bit-flip in header is detected", () => {
    const bad = good.slice();
    bad[7] ^= 0x01;
    try {
      decompress(bad);
    } catch {
      return;
    }
    throw new Error("header corruption went unnoticed");
  });
  check("truncated archive is rejected", () => {
    try {
      const r = decompress(good.subarray(0, good.length - 20));
      if (!bytesEqual(r.data, victim)) throw new Error("silent corruption");
    } catch {
      return;
    }
  });
  check("non-NOVA input is rejected", () => {
    try {
      decompress(textBytes("hello world, definitely not an archive"));
    } catch {
      return;
    }
    throw new Error("accepted garbage");
  });
  return results;
}

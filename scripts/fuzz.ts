import { compress, decompress, type Level } from "../src/lib/nova/archive";
import { lzrEncode, lzrDecode, LZR_MAX, LZR_NORMAL, LZR_FAST } from "../src/lib/nova/lzr";
import { bytesEqual } from "../src/lib/nova/util";
import { prng } from "../src/lib/nova/selftest";

const r = prng(Number(process.argv[2] || 1));
const N = Number(process.argv[3] || 300);
function gen(): Uint8Array {
  const n = Math.floor(r() ** 3 * 30000);
  const d = new Uint8Array(n);
  const kind = Math.floor(r() * 7);
  const alpha = 1 + Math.floor(r() * 255);
  for (let i = 0; i < n; i++) {
    if (kind === 0) d[i] = (r() * 256) | 0;
    else if (kind === 1) d[i] = (r() * alpha) | 0;
    else if (kind === 2) d[i] = i % (1 + (alpha % 40)) === 0 ? (r() * 256) | 0 : d[Math.max(0, i - 1 - (alpha % 7))];
    else if (kind === 3) d[i] = i > 300 && r() < 0.9 ? d[i - 1 - Math.floor(r() * 300)] : (r() * alpha) | 0;
    else if (kind === 4) d[i] = ((i * 7) >> 3) & 255;
    else if (kind === 5) d[i] = r() < 0.02 ? (r() * 256) | 0 : 0;
    else d[i] = r() < 0.5 ? 0xff : (r() * 4) | 0;
  }
  return d;
}
let bad = 0;
for (let t = 0; t < N; t++) {
  const d = gen();
  for (const o of [LZR_FAST, LZR_NORMAL, LZR_MAX]) {
    try { if (!bytesEqual(lzrDecode(lzrEncode(d, o), d.length), d)) { bad++; console.log("LZR mismatch case", t, d.length); } }
    catch (e) { bad++; console.log("LZR throw case", t, d.length, String(e)); }
  }
  if (t % 5 === 0) for (const level of ["fast", "balanced", "max"] as Level[]) {
    try {
      const { archive, report } = compress(d, { level, name: "f" });
      if (!report.verified || !bytesEqual(decompress(archive).data, d)) { bad++; console.log("ENGINE mismatch", t, level, d.length); }
      if (archive.length > d.length + 24) { bad++; console.log("EXPANSION", t, level, d.length, archive.length); }
    } catch (e) { bad++; console.log("ENGINE throw", t, level, d.length, String(e)); }
  }
}
console.log("fuzz done, failures:", bad);

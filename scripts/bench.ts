import { benchData } from "../src/lib/nova/bench";
import { getCases, refSizes } from "../src/lib/nova/corpus";

const only = process.argv.slice(2);
const pct = (s: number, o: number) => (o ? (100 - (100 * s) / o).toFixed(1) + "%" : "-");
console.log("case".padEnd(10), "orig".padStart(8), "v0.1".padStart(8), "v0.2b".padStart(8), "v0.2max".padStart(8), "unified".padStart(8), "gzip9".padStart(8), "brotli".padStart(8), " red%  ok  ms(c/d max)");
for (const c of getCases()) {
  if (only.length && !only.includes(c.id)) continue;
  const data = c.build();
  const r = benchData(data, { caseId: c.id, name: c.name, category: c.category, source: c.source, note: c.note }, refSizes(data));
  console.log(
    c.id.padEnd(10), String(r.originalSize).padStart(8), String(r.v01.size).padStart(8), String(r.v02Balanced.size).padStart(8),
    String(r.v02Max.size).padStart(8), String(r.unified.size).padStart(8), String(r.refGzip).padStart(8), String(r.refBrotli).padStart(8),
    pct(r.unified.size, r.originalSize).padStart(6), r.lossless ? "yes" : "NO!", Math.round(r.v02Max.compressMs) + "/" + Math.round(r.v02Max.decompressMs),
  );
}

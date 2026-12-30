import fs from "node:fs";
import { compress, decompress } from "../src/lib/nova/archive";
import { bytesEqual } from "../src/lib/nova/util";
const f = process.argv[2]; const lvls = (process.argv[3] || "fast,balanced,max").split(",");
const lim = Number(process.argv[4] || 1e9);
const data = new Uint8Array(fs.readFileSync(f)).subarray(0, lim);
for (const l of lvls) {
  const t = Date.now();
  const { archive, report } = compress(data, { level: l as any, name: "x", verify: false });
  const tc = Date.now() - t; const t2 = Date.now();
  const back = decompress(archive).data;
  console.log(f.split("/").pop(), l.padEnd(8), String(data.length).padStart(8), "->", String(archive.length).padStart(8), (report.reduction * 100).toFixed(1).padStart(5) + "%", report.chosen.padEnd(44), "enc", tc, "ms dec", Date.now() - t2, "ms ok", bytesEqual(back, data));
}

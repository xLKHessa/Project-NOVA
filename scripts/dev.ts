import fs from "node:fs";
import { lzCompress, lzDecompress, LZ_NORMAL } from "../src/lib/nova/lz";
import { cmEncode, cmDecode, chooseTableBits } from "../src/lib/nova/cm";
import { bytesEqual } from "../src/lib/nova/util";

const files = process.argv.slice(2);
for (const f of files) {
  const data = new Uint8Array(fs.readFileSync(f)).subarray(0, 262144);
  let t = Date.now();
  const lz = lzCompress(data, LZ_NORMAL);
  const lzOk = bytesEqual(lzDecompress(lz, data.length), data);
  const tl = Date.now() - t;
  const bits = chooseTableBits(data.length);
  const prof = Number(process.env.PROF || 2);
  t = Date.now();
  const cm = cmEncode(data, prof, bits);
  const te = Date.now() - t;
  t = Date.now();
  const back = cmDecode(cm, data.length, prof, bits);
  const td = Date.now() - t;
  console.log(f.split("/").pop(), data.length, "lz", lz.length, lzOk, tl + "ms", "cm", cm.length, bytesEqual(back, data), te + "ms/" + td + "ms", "ratio", (100 - (100 * cm.length) / data.length).toFixed(1) + "%");
}

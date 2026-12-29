/**
 * Batch CLI.
 *   npx tsx scripts/batch.ts pack   OUT.novb [--level fast|balanced|max] [--solid] FILE...
 *   npx tsx scripts/batch.ts unpack IN.novb OUTDIR
 *   npx tsx scripts/batch.ts list   IN.novb
 */
import fs from "node:fs";
import path from "node:path";
import { compressBatch, extractBundle, inspectBundle } from "../src/lib/nova/batch";
import type { Level } from "../src/lib/nova/archive";

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "pack") {
  const out = rest.shift()!;
  let level: Level = "balanced";
  let solid = false;
  const paths: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--level") level = rest[++i] as Level;
    else if (rest[i] === "--solid") solid = true;
    else paths.push(rest[i]);
  }
  const files = paths.map((p) => ({ name: p, data: new Uint8Array(fs.readFileSync(p)) }));
  const { bundle, report } = compressBatch(files, { level, solid, onTask: (d, t, l) => console.log(`[${d}/${t}] ${l}`) });
  fs.writeFileSync(out, bundle);
  console.log(`${report.files} files, ${report.originalSize} -> ${report.bundleSize} bytes (${(report.reduction * 100).toFixed(1)}% saved), ${report.duplicates} duplicate(s), ${report.groups} unit(s), ${(report.totalMs / 1000).toFixed(1)} s`);
} else if (cmd === "unpack") {
  const [inp, dir] = rest;
  for (const f of extractBundle(new Uint8Array(fs.readFileSync(inp)))) {
    const dest = path.join(dir, f.name.replace(/^([/\\]|\.\.[/\\])+/, ""));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, f.data);
    console.log("restored", dest, f.data.length);
  }
} else if (cmd === "list") {
  const info = inspectBundle(new Uint8Array(fs.readFileSync(rest[0])));
  for (const e of info.entries) console.log(String(e.size).padStart(10), `group ${e.group}`.padEnd(10), e.name);
  console.log(`${info.entries.length} files, ${info.groups} groups, ${info.total} bytes`);
} else console.log("usage: pack | unpack | list (see header of scripts/batch.ts)");

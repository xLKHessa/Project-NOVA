/**
 * Benchmark corpus (server side). Prefers REAL files found on the machine (node_modules, system
 * headers, Python stdlib, system binaries). Synthetic generators are used only where no real
 * equivalent exists and are always labelled "synthetic" - they are far more redundant than real
 * data and must not be used to claim real-world ratios.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { prng } from "./selftest";

export interface BenchCase {
  id: string;
  name: string;
  category: string;
  source: "real" | "synthetic" | "derived";
  note: string;
  build: () => Uint8Array;
}

const CAP = 256 * 1024;

function readSlice(file: string, offset = 0, len = CAP): Uint8Array | null {
  try {
    const fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    if (offset >= size) {
      fs.closeSync(fd);
      return null;
    }
    const n = Math.min(len, size - offset);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, offset);
    fs.closeSync(fd);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function concatFiles(files: string[], cap = CAP): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const f of files) {
    if (total >= cap) break;
    const s = readSlice(f, 0, cap - total);
    if (s) {
      parts.push(s);
      total += s.length;
    }
  }
  if (!total) return null;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function walk(root: string, match: (f: string, size: number) => boolean, limit: number, maxDepth = 6): string[] {
  const out: string[] = [];
  const stack: [string, number][] = [[root, 0]];
  while (stack.length && out.length < limit) {
    const [dir, depth] = stack.pop()!;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth) stack.push([p, depth + 1]);
      } else if (e.isFile()) {
        try {
          if (match(p, fs.statSync(p).size)) out.push(p);
        } catch {
          /* ignore */
        }
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

function firstExisting(paths: string[]): string | null {
  for (const p of paths) if (fs.existsSync(p)) return p;
  return null;
}

// ---------------------------------------------------------------------------
// Synthetic generators
// ---------------------------------------------------------------------------
function pick<T>(r: () => number, a: T[]): T {
  return a[Math.floor(r() * a.length)];
}

function enc(s: string) {
  return new TextEncoder().encode(s);
}

function genAccessLog(): Uint8Array {
  const r = prng(101);
  const ips = Array.from({ length: 60 }, () => `${10 + ((r() * 200) | 0)}.${(r() * 255) | 0}.${(r() * 255) | 0}.${(r() * 255) | 0}`);
  const paths = ["/", "/index.html", "/api/v1/users", "/api/v1/orders", "/static/app.js", "/static/style.css", "/login", "/logout", "/api/v1/items?page=", "/images/logo.png", "/favicon.ico", "/search?q="];
  const agents = ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", "curl/8.4.0", "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0"];
  let t = Date.UTC(2024, 2, 1, 8, 0, 0);
  let s = "";
  while (s.length < CAP) {
    t += Math.floor(r() * 4000);
    const d = new Date(t);
    const stamp = `${String(d.getUTCDate()).padStart(2, "0")}/Mar/2024:${d.toISOString().slice(11, 19)} +0000`;
    const p = pick(r, paths);
    const status = r() < 0.9 ? 200 : pick(r, [301, 304, 404, 500]);
    s += `${pick(r, ips)} - - [${stamp}] "GET ${p}${p.endsWith("=") ? (r() * 90) | 0 : ""} HTTP/1.1" ${status} ${(r() * 20000) | 0} "-" "${pick(r, agents)}"\n`;
  }
  return enc(s.slice(0, CAP));
}

function genCsv(): Uint8Array {
  const r = prng(202);
  const first = ["Anna", "Ben", "Chloe", "David", "Elena", "Farid", "Grace", "Hiro", "Isla", "Jon", "Kira", "Liam", "Maya", "Noah", "Olga", "Pete"];
  const last = ["Smith", "Garcia", "Chen", "Muller", "Rossi", "Kowalski", "Nguyen", "Silva", "Brown", "Ivanov"];
  const cities = ["London", "Berlin", "Madrid", "Tokyo", "Lagos", "Lima", "Oslo", "Pune", "Austin", "Cairo"];
  const plans = ["free", "basic", "pro", "enterprise"];
  let s = "id,first_name,last_name,email,city,plan,signup_date,balance,active\n";
  let id = 10000;
  while (s.length < CAP) {
    const f = pick(r, first);
    const l = pick(r, last);
    id += 1 + ((r() * 3) | 0);
    s += `${id},${f},${l},${f.toLowerCase()}.${l.toLowerCase()}${(r() * 99) | 0}@example.com,${pick(r, cities)},${pick(r, plans)},20${10 + ((r() * 14) | 0)}-${String(1 + ((r() * 12) | 0)).padStart(2, "0")}-${String(1 + ((r() * 28) | 0)).padStart(2, "0")},${(r() * 5000).toFixed(2)},${r() < 0.8 ? "true" : "false"}\n`;
  }
  return enc(s.slice(0, CAP));
}

function genSql(): Uint8Array {
  const r = prng(303);
  const status = ["pending", "shipped", "delivered", "cancelled", "returned"];
  let s = "CREATE TABLE orders (id INT PRIMARY KEY, customer_id INT, status VARCHAR(16), total DECIMAL(10,2), created_at TIMESTAMP);\n";
  let id = 1;
  while (s.length < CAP) {
    s += `INSERT INTO orders (id, customer_id, status, total, created_at) VALUES (${id++}, ${(r() * 4000) | 0}, '${pick(r, status)}', ${(r() * 900).toFixed(2)}, '2024-0${1 + ((r() * 9) | 0)}-${String(1 + ((r() * 28) | 0)).padStart(2, "0")} ${String((r() * 24) | 0).padStart(2, "0")}:${String((r() * 60) | 0).padStart(2, "0")}:00');\n`;
  }
  return enc(s.slice(0, CAP));
}

function genJava(): Uint8Array {
  const r = prng(404);
  const types = ["String", "int", "long", "double", "boolean", "List<String>"];
  const nouns = ["Customer", "Order", "Invoice", "Product", "Shipment", "Account", "Session", "Payment"];
  let s = "";
  let k = 0;
  while (s.length < CAP) {
    const cls = pick(r, nouns) + "Entity" + k++;
    s += `package com.example.service.model;\n\nimport java.util.List;\nimport java.util.Objects;\n\npublic class ${cls} {\n`;
    const fields = Array.from({ length: 4 + ((r() * 5) | 0) }, (_, i) => [pick(r, types), `field${i}${pick(r, ["Id", "Name", "Count", "Total", "Flag"])}`]);
    for (const [t, n] of fields) s += `    private ${t} ${n};\n`;
    s += `\n    public ${cls}() {\n    }\n\n`;
    for (const [t, n] of fields) {
      const cap = n[0].toUpperCase() + n.slice(1);
      s += `    public ${t} get${cap}() {\n        return this.${n};\n    }\n\n    public void set${cap}(${t} ${n}) {\n        this.${n} = ${n};\n    }\n\n`;
    }
    s += `    @Override\n    public boolean equals(Object o) {\n        if (this == o) return true;\n        if (o == null || getClass() != o.getClass()) return false;\n        ${cls} that = (${cls}) o;\n        return Objects.equals(${fields[0][1]}, that.${fields[0][1]});\n    }\n}\n\n`;
  }
  return enc(s.slice(0, CAP));
}

function genRecords(): Uint8Array {
  const r = prng(505);
  const rec = 32;
  const n = CAP / rec;
  const out = new Uint8Array(n * rec);
  const dv = new DataView(out.buffer);
  let id = 1000;
  let temp = 20;
  let ts = 1700000000;
  for (let i = 0; i < n; i++) {
    const o = i * rec;
    id += 1;
    ts += 1 + ((r() * 3) | 0);
    temp += (r() - 0.5) * 0.2;
    dv.setUint32(o, id, true);
    dv.setUint32(o + 4, ts, true);
    dv.setUint16(o + 8, [1, 1, 1, 2, 3][(r() * 5) | 0], true);
    dv.setUint16(o + 10, 0xbeef, true);
    dv.setFloat32(o + 12, temp, true);
    dv.setFloat32(o + 16, 1013.25 + (r() - 0.5), true);
    dv.setUint32(o + 20, (r() * 1000) | 0, true);
    // remaining 8 bytes stay zero (padding)
  }
  return out;
}

// ustar tar archive built from real files (a typical "software package" container)
function buildTar(files: string[], cap = CAP): Uint8Array | null {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const f of files) {
    let content: Buffer;
    try {
      content = fs.readFileSync(f);
    } catch {
      continue;
    }
    if (total + 512 + content.length > cap) continue;
    const header = Buffer.alloc(512);
    header.write(f.replace(/^.*node_modules\//, "package/").slice(0, 99), 0, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(content.length.toString(8).padStart(11, "0") + "\0", 124);
    header.write("14000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
    header.write("ustar\0" + "00", 257);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512);
    content.copy(padded);
    chunks.push(new Uint8Array(header), new Uint8Array(padded));
    total += 512 + padded.length;
  }
  if (!total) return null;
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

function randomBytes(n: number, seed: number) {
  const r = prng(seed);
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = (r() * 256) | 0;
  return d;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------
export function getCases(): BenchCase[] {
  const root = process.cwd();
  const nm = path.join(root, "node_modules");
  const cases: BenchCase[] = [];
  const add = (c: BenchCase) => cases.push(c);

  add({
    id: "js", name: "JavaScript (react-dom bundle)", category: "Source code", source: "real", note: "first 256 KB of a real production dependency",
    build: () => readSlice(firstExisting([path.join(nm, "react-dom/cjs/react-dom-client.development.js"), path.join(nm, "typescript/lib/typescript.js")]) ?? "", 0) ?? enc("// missing"),
  });
  add({
    id: "ts", name: "TypeScript declarations (lib.dom.d.ts)", category: "Source code", source: "real", note: "first 256 KB",
    build: () => readSlice(path.join(nm, "typescript/lib/lib.dom.d.ts")) ?? enc("// missing"),
  });
  add({
    id: "py", name: "Python stdlib (argparse, typing, subprocess…)", category: "Source code", source: "real", note: "real CPython 3.11 modules, concatenated",
    build: () => concatFiles(["argparse", "typing", "subprocess", "inspect", "dataclasses"].map((m) => `/usr/lib/python3.11/${m}.py`)) ?? genJava(),
  });
  add({
    id: "cpp", name: "C++ (libstdc++ headers)", category: "Source code", source: "real", note: "real GCC 12 headers, concatenated",
    build: () => concatFiles(["stl_algo.h", "stl_vector.h", "stl_tree.h", "basic_string.h", "stl_map.h"].map((f) => `/usr/include/c++/12/bits/${f}`)) ?? genJava(),
  });
  add({
    id: "java", name: "Java-style entity classes", category: "Source code", source: "synthetic", note: "generated boilerplate - far more repetitive than hand-written Java",
    build: genJava,
  });
  add({
    id: "text", name: "Markdown / prose documentation", category: "Text & logs", source: "real", note: "real README/CHANGELOG files from dependencies",
    build: () => {
      const files = walk(nm, (f, s) => /\.md$/i.test(f) && s > 2000, 60);
      return concatFiles(files) ?? enc("no markdown files found");
    },
  });
  add({
    id: "log", name: "Web server access log", category: "Text & logs", source: "synthetic", note: "nginx-style combined log, deterministic generator",
    build: genAccessLog,
  });
  add({
    id: "json", name: "JSON metadata (package manifests)", category: "Text & logs", source: "real", note: "real package.json files concatenated",
    build: () => {
      const files = walk(nm, (f) => /package\.json$/.test(f), 160, 3);
      return concatFiles(files) ?? enc("{}");
    },
  });
  add({
    id: "csv", name: "CSV customer export", category: "Databases", source: "synthetic", note: "typical database table export, deterministic generator",
    build: genCsv,
  });
  add({
    id: "sql", name: "SQL dump (INSERT statements)", category: "Databases", source: "synthetic", note: "pg_dump/mysqldump-style rows",
    build: genSql,
  });
  add({
    id: "exe-node", name: "Executable code (Node.js binary, .text slice)", category: "Executables & packages", source: "real", note: "256 KB of x86-64 machine code from the node ELF binary",
    build: () => readSlice(process.execPath, 24 * 1024 * 1024) ?? randomBytes(CAP, 1),
  });
  add({
    id: "exe-lib", name: "Shared library (libstdc++.so)", category: "Executables & packages", source: "real", note: "256 KB slice of a real shared object",
    build: () => {
      const f = firstExisting(["/usr/lib/x86_64-linux-gnu/libstdc++.so.6", "/usr/lib/aarch64-linux-gnu/libstdc++.so.6", "/bin/bash"]);
      return (f && readSlice(f, 131072)) || randomBytes(CAP, 2);
    },
  });
  add({
    id: "tar", name: "Software package (tar of react)", category: "Executables & packages", source: "real", note: "ustar archive built from real files in node_modules/react",
    build: () => buildTar(walk(path.join(nm, "react"), () => true, 200, 5)) ?? randomBytes(CAP, 3),
  });
  add({
    id: "records", name: "Fixed-width binary records", category: "Binary data", source: "synthetic", note: "32-byte sensor records with counters, floats and padding",
    build: genRecords,
  });
  add({
    id: "mixed", name: "Mixed binary (code + text + zero padding)", category: "Binary data", source: "derived", note: "concatenation of real code, real text and sparse regions",
    build: () => {
      const a = readSlice(process.execPath, 30 * 1024 * 1024, 96 * 1024) ?? randomBytes(96 * 1024, 4);
      const b = readSlice(path.join(nm, "typescript/lib/lib.dom.d.ts"), 0, 96 * 1024) ?? enc("x");
      const out = new Uint8Array(a.length + b.length + 64 * 1024);
      out.set(a, 0);
      out.set(b, a.length);
      for (let i = 0; i < 64 * 1024; i += 97) out[a.length + b.length + i] = (i >> 5) & 255;
      return out;
    },
  });
  add({
    id: "gz", name: "Already-compressed (gzip of real JS)", category: "Negative controls", source: "derived", note: "gzip stream produced by Node zlib purely as a control input",
    build: () => new Uint8Array(zlib.gzipSync(readSlice(path.join(nm, "typescript/lib/typescript.js"), 3 << 20, 400 * 1024) ?? enc("x"), { level: 9 })).subarray(0, CAP),
  });
  add({
    id: "random", name: "Random bytes", category: "Negative controls", source: "synthetic", note: "uniform random - mathematically incompressible",
    build: () => randomBytes(CAP, 12345),
  });
  return cases;
}

export function refSizes(data: Uint8Array): { gzip: number; brotli: number } {
  const gz = zlib.gzipSync(data, { level: 9 }).length;
  const br = zlib.brotliCompressSync(data, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length },
  }).length;
  return { gzip: gz, brotli: br };
}

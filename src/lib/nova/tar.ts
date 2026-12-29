/** Minimal ustar writer so extracted bundles can be downloaded as one file. */
export function makeTar(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const octal = (v: number, len: number) => enc.encode(v.toString(8).padStart(len - 1, "0") + "\0");
  for (const f of files) {
    const h = new Uint8Array(512);
    let name = f.name.replace(/^[/\\]+/, "").replace(/\\/g, "/");
    if (enc.encode(name).length > 100) name = name.slice(-90);
    h.set(enc.encode(name).subarray(0, 100), 0);
    h.set(octal(0o644, 8), 100);
    h.set(octal(0, 8), 108);
    h.set(octal(0, 8), 116);
    h.set(octal(f.data.length, 12), 124);
    h.set(octal(Math.floor(Date.now() / 1000), 12), 136);
    h.fill(0x20, 148, 156);
    h[156] = 0x30;
    h.set(enc.encode("ustar\0" + "00"), 257);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += h[i];
    h.set(enc.encode(sum.toString(8).padStart(6, "0") + "\0 "), 148);
    parts.push(h, f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

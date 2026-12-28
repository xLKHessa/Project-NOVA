/**
 * NOVA stage 4 (Structural Transformation).
 *
 * Transform 1: x86 CALL/JMP address normalisation. Relative branch targets (E8/E9 rel32) are
 * rewritten as absolute addresses so repeated calls to the same function become identical byte
 * sequences. The opcode bytes are untouched and the scan skips the same 4 bytes in both
 * directions, so the transform is exactly invertible.
 */
export const TRANSFORM_NONE = 0;
export const TRANSFORM_X86 = 1;

export function transformName(id: number): string {
  return id === TRANSFORM_X86 ? "x86 branch normalisation" : "none";
}

export function applyTransform(id: number, data: Uint8Array): Uint8Array {
  if (id === TRANSFORM_NONE) return data;
  if (id === TRANSFORM_X86) return x86(data, true);
  throw new Error("Unknown transform " + id);
}

export function invertTransform(id: number, data: Uint8Array): Uint8Array {
  if (id === TRANSFORM_NONE) return data;
  if (id === TRANSFORM_X86) return x86(data, false);
  throw new Error("Unknown transform " + id);
}

function x86(src: Uint8Array, forward: boolean): Uint8Array {
  const n = src.length;
  const out = src.slice();
  let i = 0;
  while (i + 5 <= n) {
    const op = out[i];
    if (op === 0xe8 || op === 0xe9) {
      const v = (out[i + 1] | (out[i + 2] << 8) | (out[i + 3] << 16) | (out[i + 4] << 24)) >>> 0;
      const r = forward ? (v + i + 5) >>> 0 : (v - (i + 5)) >>> 0;
      out[i + 1] = r & 255;
      out[i + 2] = (r >>> 8) & 255;
      out[i + 3] = (r >>> 16) & 255;
      out[i + 4] = (r >>> 24) & 255;
      i += 5;
    } else i++;
  }
  return out;
}

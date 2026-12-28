export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 2 : 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(2)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

export function fmtPct(reduction: number, digits = 1): string {
  return `${(reduction * 100).toFixed(digits)}%`;
}

export function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function fmtSpeed(bytes: number, ms: number): string {
  if (ms <= 0) return "-";
  const bps = bytes / (ms / 1000);
  return bps >= 1048576 ? `${(bps / 1048576).toFixed(2)} MB/s` : `${(bps / 1024).toFixed(0)} KB/s`;
}

export function hex32(n: number): string {
  return n.toString(16).padStart(8, "0").toUpperCase();
}

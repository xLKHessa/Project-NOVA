# Project NOVA - Neural Optimized Variable Architecture

A from-scratch lossless compression research engine. **No zlib, zstd, brotli or any compression
library is used by NOVA** (Node's zlib appears only in the benchmark harness as a measurement
baseline and to fabricate an "already compressed" negative-control file).

## Layout

| Path | What |
| --- | --- |
| `src/lib/nova/util.ts` | CRC32, LEB128 varints, byte reader/writer |
| `src/lib/nova/lz.ts` | **v0.1** LZ77 hash-chain engine with run, match and repeat-offset tokens |
| `src/lib/nova/cm.ts` | **v0.2** context-mixing predictor + custom range coder |
| `src/lib/nova/analyzer.ts` | file analyzer, pattern miner, record-stride detector |
| `src/lib/nova/transform.ts` | invertible x86 branch normalisation |
| `src/lib/nova/archive.ts` | archive container, strategy optimizer, `compress` / `decompress` |
| `src/lib/nova/selftest.ts` | strict byte-for-byte reconstruction tests |
| `src/lib/nova/bench.ts`, `corpus.ts` | benchmark harness and corpus (real + labelled synthetic + negative controls) |

## CLI

```bash
npx tsx scripts/selftest.ts        # 112 strict round-trip / integrity tests
npx tsx scripts/bench.ts           # full v0.1 vs v0.2 benchmark (add case ids to filter: js py exe-node)
npx tsx scripts/big.ts FILE max    # unified engine on one file (max | balanced | fast)
```

## Design decision: maximum compression first

v0.2 defaults to the *Maximum* level. *Balanced* and *Fast* exist; speed tuning (WASM, parallel blocks)
comes after the ratio ceiling is established.

## Honest limits

No lossless algorithm can shrink every file. NOVA targets >= 75 % only where redundancy exists and
stores random / already-compressed data unchanged (cost: a 16-byte header).

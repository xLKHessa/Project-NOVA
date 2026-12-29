# Project NOVA v0.3 - lossless compression research engine

From-scratch lossless compression (no zlib / zstd / brotli inside NOVA; Node zlib is used only as a measurement baseline in `scripts/bench.ts`).

## What changed in v0.3

### Errors found in v0.2 and fixed
| # | Problem | Fix |
|---|---------|-----|
| 1 | **Fast / Balanced / Maximum produced identical output** for every file the analyzer called "compressed" (JPEG, PNG, MP3 tag, `RIFF`...). Those files bypassed all real compressors at every level. `RIFF` was also mislabelled: WAV is raw PCM and compresses well. | Media-aware analyzer (`media.ts`), dedicated JPEG engine, raw media models; levels now select different engines (see below). |
| 2 | WAV / BMP / TGA / PPM / Y4M were treated as opaque bytes (WAV: 0 %, BMP: 10 % at Fast, 41 % at Max). | Geometry detection + pixel / sample neighbourhood contexts (BMP 52 %, WAV 43 %). |
| 3 | Record stride was stored in **one byte** (max 255), so image rows could not be described. | v2 header stores stride, bytes-per-pixel, data offset and frame size as varints. |
| 4 | v0.1 LZ wrote raw varint tokens: every literal cost 8 bits. | LZR engine: all decisions are range coded (25-35 % smaller). |
| 5 | Balanced / Max spent 10-25 s of context mixing on data the LZ stage had already reduced by 99.99 % (e.g. 6 MB of zeros). | Early-out when the cheap engine already leaves < 1 % (< 0.2 % for Max). |
| 6 | Random / encrypted data: the analyzer's repeat detector used a 24-bit presence table (1.6 % false repeats, threshold 2 %, 16 MB allocated per analysis) and the LZ search ran at full depth - 30 s for 6 MB. | Exact 32-bit hash table, skip-acceleration in the match finder, 64 KB probe: 6 MB random now takes 0.1 s. |
| 7 | Maximum level ran LZ + record + plain CM + x86 CM trials on the **whole file** (up to 4 full context-mixing passes). | Strategy chosen by trial-encoding a 64 KB sample, then one full pass. |
| 8 | The "truncated archive is rejected" self-test could never fail (its own `throw` was swallowed by its `catch`). | Test rewritten; 214 strict tests now run (112 before). |

### New features
* **Levels that really differ**
  * `fast`: LZR (shallow match search), MB/s speeds.
  * `balanced`: deep lazy LZR + light context-mixing model (media-lite for images / audio / video), bounded to 8 MB.
  * `max`: exhaustive LZR + full context mixing; model (generic / records / x86 / media) picked by sample trials.
* **Lossless JPEG recompression** (`jpeg.ts`): baseline / extended-sequential Huffman JPEG -> DCT coefficients -> neighbour-context range coding -> bit-exact Huffman rebuild (proved at compression time; otherwise the file is left alone). 15 % smaller on a 1536x1024 photo where v0.2 and gzip/brotli gain 0 %.
* **Raw image / audio / video models**: BMP, PPM/PGM, TGA, WAV (PCM), Y4M. Contexts: W, N, NW, NE, gradient, inter-channel, previous frame, linear audio predictor.
* **LZR engine** (`lzr.ts`): LZ77 + four repeat offsets + order-1 / matched-literal coding + range coder.
* **Batch compression** (`batch.ts`, UI worker pool, `scripts/batch.ts`): many files or folders, exact-duplicate detection, optional solid grouping, parallel workers, one verified `.novb` bundle, partial extraction.
* **Faster context mixing**: nibble-bucketed hash tables (~25 % faster).
* **Backward compatible**: v0.1 / v0.2 archives still decode (tested with fixtures).

## Benchmarks (this repo's test files, single thread)
| file | size | Fast | Balanced | Max | gzip -9 | brotli -11 |
|------|-----:|-----:|---------:|----:|--------:|-----------:|
| photo.jpg (JPEG) | 359 467 | 15.3 % | 15.3 % | 15.3 % | 0.0 % | 0.0 % |
| photo.bmp 512x512 | 786 570 | 33.0 % | 51.0 % | 51.8 % | 21.7 % | 33.9 % |
| tone.wav stereo 16-bit | 529 244 | 8.4 % | 41.7 % | 42.5 % | 5.1 % | 14.2 % |
| clip.y4m raw video | 460 962 | 63.1 % | 79.4 % | 79.6 % | 54.7 % | 66.4 % |
| source text | 84 895 | 68.6 % | 75.3 % | 76.5 % | 69.6 % | 73.7 % |
| package-lock.json | 398 467 | 78.3 % | 82.2 % | 83.0 % | 78.1 % | 81.3 % |
| random 6 MB | 6 000 000 | stored in 0.1 s | | | | |

v0.2 on the same files: JPEG 0.0 %, WAV 0.0 %, BMP 10.1 % / 36.1 % / 40.8 % (Fast / Balanced / Max), with all three levels giving identical output on JPEG and WAV.

JPEG uses one lossless model at every level (it is already fast), so Fast / Balanced / Max are equal for JPEG by design.

## Layout
| Path | What |
|------|------|
| `src/lib/nova/coder.ts` | shared adaptive bit coder (encoder and decoder run the same model code) |
| `src/lib/nova/lzr.ts` | **v0.3** LZ + range coding engine |
| `src/lib/nova/cm.ts` | context-mixing predictor, now with media profiles 4 / 5 |
| `src/lib/nova/jpeg.ts` | lossless JPEG recompression |
| `src/lib/nova/media.ts` | raw image / audio / video detection |
| `src/lib/nova/analyzer.ts` | file analyzer, pattern miner, stride detector |
| `src/lib/nova/archive.ts` | archive container v2 (reads v1), level planner, compress / decompress |
| `src/lib/nova/batch.ts` | `.novb` bundles, dedupe, solid groups |
| `src/lib/nova/worker.ts`, `pool.ts` | Web Worker host and parallel pool |
| `src/lib/nova/selftest.ts`, `fixtures.ts` | 214 strict round-trip / integrity / compatibility tests |
| `src/components/Lab.tsx` | drag-and-drop batch UI |

## CLI
```
npx tsx scripts/selftest.ts                       # 214 strict tests
npx tsx scripts/bench.ts FILE...                  # all levels vs gzip / brotli
npx tsx scripts/t.ts FILE fast,balanced,max       # one file, chosen levels
npx tsx scripts/batch.ts pack out.novb --level max --solid FILE...
npx tsx scripts/batch.ts unpack out.novb outdir
npx tsx scripts/fuzz.ts SEED CASES                # randomized round-trip fuzzing
```

## Honest limits
No lossless algorithm can shrink every file. Random, encrypted and already-optimised data (PNG, MP4, MP3, ZIP) is stored unchanged for a ~16 byte header. Going further on PNG / H.264 / MP3 needs bit-exact re-encoders (precomp-style); JPEG is the only packed format handled today.

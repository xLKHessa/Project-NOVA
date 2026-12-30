# NOVA 0.4

Lossless compression written from scratch, with one format: `.nova`.

* one file in -> `name.ext.nova` -> restores as `name.ext`, no folder
* several files or a folder -> one `.nova` -> restores into a folder

## Use
Web app: drop files or a folder to compress; drop a `.nova` to restore. Browsers cannot create folders from a
normal download, so a multi-file restore downloads a ZIP holding the folder. Chromium browsers also offer
"Save as folder". The command line always writes real folders:

    npx tsx scripts/nova.ts c [-l fast|balanced|max] [-o out.nova] PATH...
    npx tsx scripts/nova.ts x out.nova [-d DIR]
    npx tsx scripts/nova.ts l out.nova
    npx tsx scripts/selftest.ts
    npx tsx scripts/bench.ts FILE...

## Engines added in 0.4
| Engine | File | Input |
|---|---|---|
| NOVA-PIX | `image.ts` | BMP, PPM/PGM, TGA, Y4M, PNG pixels |
| NOVA-WAVE | `audio.ts` | PCM WAV 8/16/24 bit |
| NOVA-JPEG | `jpegx.ts` | baseline and progressive JPEG |
| NOVA-REFLATE | `deflate.ts`, `precomp.ts` | PNG, ZIP/DOCX/APK/JAR, gzip, PDF |

## Measured (Max level, one machine, small test set)
| File | 0.3 | 0.4 | brotli -11 |
|---|---:|---:|---:|
| Baseline JPEG | 13.1% | 17.0% | 0.0% |
| Progressive JPEG | 0.0% | 9.7% | 0.0% |
| PNG photo | 0.0% | 32.2% | 0.0% |
| BMP photo | 43.3% | 54.2% | 27% |
| WAV (synthetic notes) | 47.1% | 60.7% | 27% |
| Y4M (panned still with noise) | 70.6% | 75.1% | 67% |
| ZIP containing a PNG | 0.0% | 31.3% | 0.0% |
| DOCX-style ZIP | 0.0% | 17.3% | 0.0% |
| PDF | 0.0% | 19.7% | 0.0% |

The audio and video test files are synthetic; real recordings will differ.

## Fixed in 0.4
* Extracting a bundle could overwrite files with the same name, and stored paths were not checked (`../`).
* A crashed Web Worker stalled the rest of the queue; cancelling left jobs hanging.

## Limits
* MP4, MP3, AAC, WebP, HEIC and encrypted data are normally stored at about their original size. Lossless tools
  cannot shrink them much without re-implementing each codec, which NOVA does not do.
* Arithmetic-coded or 12-bit JPEG, interlaced or 16-bit PNG and compressed WAV fall back to general engines.
* Decompression costs about as much time as compression for the media and container engines.
* `.nova` files made by 0.4 need 0.4. Older 0.1-0.3 archives and `.novb` bundles still open.
* The Electron desktop wrapper from the original repository is not part of this web project.

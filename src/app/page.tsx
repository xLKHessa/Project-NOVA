import Lab from "@/components/Lab";

const NEW = [
  ["Levels that really differ", "Fast = LZR (MB/s). Balanced = deep LZR + light context mixing. Maximum = exhaustive LZR + full context mixing, with the model picked by trial-encoding a sample. v0.2 skipped any file it labelled 'compressed' at every level, so all three gave identical bytes."],
  ["Lossless JPEG recompression", "Baseline JPEGs are decoded to DCT coefficients, re-modelled with neighbour contexts and rebuilt bit-for-bit. Typically 10-20 % smaller, where v0.2 and every general-purpose compressor get ~0 %."],
  ["Raw image, audio and video models", "BMP, PPM/PGM, TGA, WAV and Y4M are detected; the predictor sees pixel / sample neighbours (W, N, NW, NE, gradient, previous frame, inter-channel). BMP: 10 % -> 52 %, WAV: 0 % -> 43 %."],
  ["LZR engine", "LZ77 with repeat offsets whose every decision is range coded. 25-35 % smaller than v0.1 at similar speed - the new fast and balanced base."],
  ["Batch bundles", "Many files or folders in parallel on a worker pool, exact-duplicate detection, optional solid grouping, one verified .novb bundle."],
  ["Faster context mixing", "Nibble-bucketed hash tables cut cache misses (~25 % faster). v0.1 / v0.2 archives still decode."],
];

export default function Home() {
  return (
    <div className="space-y-12">
      <section className="space-y-4">
        <h1 className="text-4xl font-semibold tracking-tight text-white md:text-5xl">
          Compress anything. <span className="bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">Prove it is lossless.</span>
        </h1>
        <p className="max-w-3xl text-slate-400">
          NOVA is a from-scratch compression research engine (no zlib, no zstd, no brotli). v0.3 adds media-aware models, lossless JPEG recompression, genuinely different speed levels and parallel batch compression.
        </p>
      </section>

      <Lab />

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">What is new in v0.3</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {NEW.map(([t, d]) => (
            <div key={t} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div className="text-sm font-semibold text-cyan-200">{t}</div>
              <p className="mt-1 text-sm text-slate-400">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-slate-500">
          Honest limits: no lossless algorithm shrinks every file. Random, encrypted and already-optimised data (PNG, MP4, MP3, ZIP) is stored unchanged for a ~16 byte header. PNG / video / audio codecs would need bit-exact re-encoders to go further; JPEG is the one packed format NOVA recompresses today.
        </p>
      </section>
    </div>
  );
}

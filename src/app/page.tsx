import Link from "next/link";
import Lab from "@/components/Lab";

const ENGINES: [string, string][] = [
  ["Images and raw video", "NOVA-PIX predicts each pixel from its neighbours, other colour channels and the motion-compensated previous frame."],
  ["Audio (WAV)", "NOVA-WAVE runs adaptive least-squares and neural filters and codes only what they fail to predict."],
  ["JPEG", "Baseline and progressive JPEGs are re-coded from their DCT coefficients and rebuilt bit for bit."],
  ["PNG, ZIP, DOCX, PDF, gzip", "The hidden DEFLATE streams are opened, recompressed with stronger engines and rebuilt exactly."],
];

export default function Home() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-white">
          NOVA <span className="text-cyan-300">.nova</span>
        </h1>
        <p className="mt-2 max-w-2xl text-slate-400">
          Lossless compression written from scratch. One file restores as that file; several restore as a folder.
        </p>
      </header>
      <Lab />
      <section className="mt-10">
        <h2 className="font-semibold text-white">What happens to each file type</h2>
        <dl className="mt-3 grid gap-4 sm:grid-cols-2">
          {ENGINES.map(([title, text]) => (
            <div key={title} className="rounded-xl border border-white/10 p-4">
              <dt className="font-medium text-slate-200">{title}</dt>
              <dd className="mt-1 text-sm text-slate-400">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-slate-500">
          MP4, MP3, WebP, HEIC and encrypted data are already near their limit and usually stay about the same size. NOVA never discards quality to make them smaller.{" "}
          <Link href="/selftest" className="underline hover:text-slate-300">
            Run the self-tests
          </Link>
        </p>
      </section>
    </main>
  );
}

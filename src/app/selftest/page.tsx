import Link from "next/link";
import SelfTest from "@/components/SelfTest";

export const metadata = { title: "NOVA self-test" };

export default function Page() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <Link href="/" className="text-sm underline">
        Back to compressor
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-white">Self-test</h1>
      <p className="mt-2 text-slate-400">Byte-for-byte reconstruction of every engine, old archive compatibility and corruption detection, run on your device.</p>
      <SelfTest />
    </main>
  );
}

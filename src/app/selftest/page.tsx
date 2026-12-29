import SelfTest from "@/components/SelfTest";

export const metadata = { title: "NOVA self-test" };

export default function Page() {
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold text-white">Self-test</h1>
      <p className="max-w-2xl text-slate-400">
        Runs the strict byte-for-byte reconstruction suite on the server: every engine and level, edge cases, raw media, JPEG recompression, legacy v0.1 / v0.2 archive compatibility, batch bundles and corruption detection.
      </p>
      <SelfTest />
    </div>
  );
}

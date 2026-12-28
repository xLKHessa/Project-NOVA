import BenchmarkRunner from "@/components/BenchmarkRunner";

export const metadata = { title: "NOVA benchmarks" };

export default function BenchmarkPage() {
  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-cyan-300">Benchmark suite</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">v0.1 vs v0.2 on representative files</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          Real source code, documentation, JSON, executables, shared libraries and a software package (tar), plus clearly-labelled synthetic logs and database exports,
          binary records, and negative controls (random and already-gzipped data). Each engine compresses and decompresses every file; the result is compared
          byte-for-byte. Results are saved to the database.
        </p>
      </header>
      <BenchmarkRunner />
    </div>
  );
}

import { runSelfTests } from "@/lib/nova/selftest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const t = Date.now();
  const results = runSelfTests();
  const failed = results.filter((r) => !r.ok);
  return Response.json({ total: results.length, passed: results.length - failed.length, failed, ms: Date.now() - t, results });
}

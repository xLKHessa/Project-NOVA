import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { benchmarkResults } from "@/db/schema";
import { benchData, type BenchResult } from "@/lib/nova/bench";
import { getCases, refSizes } from "@/lib/nova/corpus";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET() {
  const cases = getCases().map(({ id, name, category, source, note }) => ({ id, name, category, source, note }));
  let latest: { runId: string; createdAt: string; results: BenchResult[] } | null = null;
  try {
    const last = await db.select().from(benchmarkResults).orderBy(desc(benchmarkResults.id)).limit(1);
    if (last.length) {
      const rows = await db.select().from(benchmarkResults).where(eq(benchmarkResults.runId, last[0].runId)).orderBy(benchmarkResults.id);
      latest = { runId: last[0].runId, createdAt: last[0].createdAt.toISOString(), results: rows.map((r) => r.data as BenchResult) };
    }
  } catch {
    latest = null;
  }
  return Response.json({ cases, latest });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { caseId?: string; runId?: string };
  const c = getCases().find((x) => x.id === body.caseId);
  if (!c || !body.runId) return Response.json({ error: "unknown case" }, { status: 400 });
  const data = c.build();
  const ref = refSizes(data);
  const result = benchData(data, { caseId: c.id, name: c.name, category: c.category, source: c.source, note: c.note }, ref);
  try {
    await db.insert(benchmarkResults).values({
      runId: body.runId,
      caseId: c.id,
      category: c.category,
      name: c.name,
      originalSize: result.originalSize,
      bestSize: result.bestSize,
      lossless: result.lossless,
      data: result,
    });
  } catch {
    /* persistence is best-effort */
  }
  return Response.json(result);
}

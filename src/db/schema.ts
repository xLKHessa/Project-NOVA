import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const benchmarkResults = pgTable("benchmark_results", {
  id: serial("id").primaryKey(),
  runId: text("run_id").notNull(),
  caseId: text("case_id").notNull(),
  category: text("category").notNull(),
  name: text("name").notNull(),
  originalSize: integer("original_size").notNull(),
  bestSize: integer("best_size").notNull(),
  lossless: boolean("lossless").notNull(),
  data: jsonb("data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// NOYAU VERROUILLÉ. Les tâches de fond : une file en base, prise par /api/cron
// (appelé chaque minute par l'orchestrateur) ou par runDueJobs().
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { getDb } from "./db";
import { job } from "./db/schema";
import { newId } from "./ids";

type Handler = (payload: Record<string, unknown>) => Promise<void>;
const handlers = new Map<string, Handler>();

export function registerJob(type: string, handler: Handler) {
  handlers.set(type, handler);
}

export async function enqueue(type: string, payload: Record<string, unknown> = {}, runAt = new Date()) {
  const id = newId("job_");
  await getDb().insert(job).values({ id, type, payload, runAt });
  return id;
}

const MAX_ATTEMPTS = 5;

/** Prend les tâches dues une par une ; une tâche en échec repart plus tard. */
export async function runDueJobs(limit = 20): Promise<{ done: number; failed: number }> {
  const db = getDb();
  let done = 0, failed = 0;
  for (let i = 0; i < limit; i++) {
    const [next] = await db.select().from(job).where(and(eq(job.status, "queued"), lte(job.runAt, new Date()))).orderBy(asc(job.runAt)).limit(1);
    if (!next) break;
    // Réservation : seule la première mise à jour gagne.
    const taken = await db.update(job).set({ status: "running", attempts: sql`${job.attempts} + 1` }).where(and(eq(job.id, next.id), eq(job.status, "queued"))).returning();
    if (!taken.length) continue;
    const handler = handlers.get(next.type);
    try {
      if (!handler) throw new Error(`aucun gestionnaire pour ${next.type}`);
      await handler(next.payload ?? {});
      await db.update(job).set({ status: "done" }).where(eq(job.id, next.id));
      done++;
    } catch (e) {
      const attempts = next.attempts + 1;
      const retry = attempts < MAX_ATTEMPTS;
      await db.update(job).set({
        status: retry ? "queued" : "failed",
        lastError: e instanceof Error ? e.message : String(e),
        runAt: new Date(Date.now() + 2 ** attempts * 30_000),
      }).where(eq(job.id, next.id));
      failed++;
    }
  }
  return { done, failed };
}

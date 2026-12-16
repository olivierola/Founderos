// NOYAU VERROUILLÉ. Le journal d'audit.
import { getDb } from "./db";
import { auditLog } from "./db/schema";
import { newId } from "./ids";

export async function audit(entry: { organizationId?: string | null; actorId?: string | null; action: string; target?: string | null; metadata?: Record<string, unknown> }) {
  try {
    await getDb().insert(auditLog).values({ id: newId("aud_"), organizationId: entry.organizationId ?? null, actorId: entry.actorId ?? null, action: entry.action, target: entry.target ?? null, metadata: entry.metadata ?? {} });
  } catch (e) {
    // L'audit ne fait jamais échouer l'action qu'il trace.
    console.error("[audit]", e instanceof Error ? e.message : e);
  }
}

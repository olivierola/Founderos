import { sql } from "drizzle-orm";
import { getDb } from "@/core/db";

export const dynamic = "force-dynamic";

/** La santé : l'application répond et la base aussi. Lue par Cyberlogie et l'orchestrateur. */
export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: true, version: process.env.APP_VERSION ?? null });
  } catch (e) {
    return Response.json({ ok: false, db: false, error: e instanceof Error ? e.message : String(e) }, { status: 503 });
  }
}

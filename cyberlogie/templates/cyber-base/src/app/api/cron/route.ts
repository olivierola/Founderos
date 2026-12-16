import { env } from "@/core/env";
import { runDueJobs } from "@/core/jobs";
import "@/core/webhooks";

export const dynamic = "force-dynamic";

/** Appelé chaque minute par l'orchestrateur (Authorization: Bearer CRON_SECRET). */
export async function POST(req: Request) {
  const secret = env().CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "refusé" }, { status: 401 });
  return Response.json(await runDueJobs());
}

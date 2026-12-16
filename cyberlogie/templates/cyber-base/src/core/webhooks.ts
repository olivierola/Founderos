// NOYAU VERROUILLÉ. Les webhooks sortants : chaque événement part en tâche de
// fond, signé (en-tête Cyber-Signature : t=<horodatage>,v1=<hmac sha256>).
import { and, eq } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { getDb } from "./db";
import { webhookEndpoint } from "./db/schema";
import { enqueue, registerJob } from "./jobs";

export function sign(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

export async function emitEvent(organizationId: string, type: string, data: Record<string, unknown>) {
  const endpoints = await getDb().select().from(webhookEndpoint).where(and(eq(webhookEndpoint.organizationId, organizationId), eq(webhookEndpoint.enabled, true)));
  for (const ep of endpoints) {
    if (!(ep.events ?? ["*"]).some((e) => e === "*" || e === type)) continue;
    await enqueue("webhook.deliver", { endpointId: ep.id, type, data, at: new Date().toISOString() });
  }
}

registerJob("webhook.deliver", async (p) => {
  const [ep] = await getDb().select().from(webhookEndpoint).where(eq(webhookEndpoint.id, String(p.endpointId))).limit(1);
  if (!ep || !ep.enabled) return;
  const body = JSON.stringify({ type: p.type, data: p.data, created_at: p.at });
  const res = await fetch(ep.url, { method: "POST", headers: { "content-type": "application/json", "cyber-signature": sign(ep.secret, body) }, body, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`webhook ${ep.url} : HTTP ${res.status}`);
});

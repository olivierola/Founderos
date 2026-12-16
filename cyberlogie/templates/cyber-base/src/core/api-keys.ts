// NOYAU VERROUILLÉ. Les clés d'API : « cy_… », montrée une seule fois, gardée en empreinte.
import { and, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { apiKey } from "./db/schema";
import { newId, sha256 } from "./ids";

export async function createApiKey(organizationId: string, name: string, createdBy: string | null) {
  const secret = "cy_" + randomBytes(24).toString("base64url");
  const id = newId("key_");
  await getDb().insert(apiKey).values({ id, organizationId, name, prefix: secret.slice(0, 10), hash: sha256(secret), createdBy });
  return { id, secret };
}

export async function revokeApiKey(organizationId: string, id: string) {
  await getDb().update(apiKey).set({ revokedAt: new Date() }).where(and(eq(apiKey.id, id), eq(apiKey.organizationId, organizationId)));
}

/** L'organisation d'une requête signée par une clé (Authorization: Bearer cy_…). */
export async function verifyApiKey(req: Request): Promise<{ organizationId: string; keyId: string } | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token.startsWith("cy_")) return null;
  const [k] = await getDb().select().from(apiKey).where(and(eq(apiKey.hash, sha256(token)), isNull(apiKey.revokedAt))).limit(1);
  if (!k) return null;
  await getDb().update(apiKey).set({ lastUsedAt: new Date() }).where(eq(apiKey.id, k.id));
  return { organizationId: k.organizationId, keyId: k.id };
}

// NOYAU VERROUILLÉ. Les drapeaux de fonctionnalité.
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { featureFlag } from "./db/schema";

export async function isEnabled(key: string, organizationId?: string | null): Promise<boolean> {
  const [f] = await getDb().select().from(featureFlag).where(eq(featureFlag.key, key)).limit(1);
  if (!f) return false;
  if (f.enabled) return true;
  return !!organizationId && (f.organizationIds ?? []).includes(organizationId);
}

export async function setFlag(key: string, enabled: boolean, organizationIds: string[] = [], description?: string) {
  await getDb().insert(featureFlag).values({ key, enabled, organizationIds, description })
    .onConflictDoUpdate({ target: featureFlag.key, set: { enabled, organizationIds, description, updatedAt: new Date() } });
}

import { eq } from "drizzle-orm";
import { verifyApiKey } from "@/core/api-keys";
import { getDb } from "@/core/db";
import { organization } from "@/core/db/schema";

export const dynamic = "force-dynamic";

/** Exemple d'API publique : l'organisation de la clé. */
export async function GET(req: Request) {
  const key = await verifyApiKey(req);
  if (!key) return Response.json({ error: "clé d'API invalide" }, { status: 401 });
  const [org] = await getDb().select().from(organization).where(eq(organization.id, key.organizationId)).limit(1);
  return Response.json({ organization: org ? { id: org.id, name: org.name, slug: org.slug } : null });
}

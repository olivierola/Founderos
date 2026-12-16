import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/core/db";
import { apiKey } from "@/core/db/schema";
import { requirePermission } from "@/core/session";
import { Button, Card, PageTitle } from "@/components/ui";
import { revokeKeyAction } from "./actions";
import { CreateKey } from "./CreateKey";

export default async function ApiKeys() {
  const ctx = await requirePermission("apikeys.manage");
  const keys = await getDb().select().from(apiKey).where(and(eq(apiKey.organizationId, ctx.orgId), isNull(apiKey.revokedAt)));
  return (
    <>
      <PageTitle sub="Pour appeler /api/v1 au nom de l'organisation.">Clés d'API</PageTitle>
      <Card className="mb-6"><CreateKey /></Card>
      <Card>
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-b border-zinc-100 py-2 text-sm last:border-0">
            <span>{k.name} <span className="font-mono text-zinc-500">{k.prefix}…</span></span>
            <form action={revokeKeyAction}><input type="hidden" name="id" value={k.id} /><Button variant="ghost" type="submit">Révoquer</Button></form>
          </div>
        ))}
        {!keys.length && <p className="text-sm text-zinc-500">Aucune clé.</p>}
      </Card>
    </>
  );
}

import { adminAction, adminAuthorized, backup, listTables, migrations, readOnlyQuery, tableRows } from "@/core/cyber-admin";

export const dynamic = "force-dynamic";

/** Réservé à Cyberlogie (Authorization: Bearer CYBER_ADMIN_TOKEN). NOYAU VERROUILLÉ. */
export async function POST(req: Request) {
  if (!adminAuthorized(req)) return Response.json({ error: "refusé" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { op?: string; table?: string; limit?: number; offset?: number; sql?: string } & Record<string, unknown>;
  try {
    switch (body.op) {
      case "tables": return Response.json({ tables: await listTables() });
      case "rows": return Response.json(await tableRows(String(body.table ?? ""), body.limit, body.offset));
      case "query": return Response.json(await readOnlyQuery(String(body.sql ?? "")));
      case "migrations": return Response.json({ migrations: await migrations() });
      case "admin": return Response.json(await adminAction(body as Record<string, unknown>));
      case "version": return Response.json({ template: "cyber-base", version: "1.2.2" });
      case "backup": {
        const blob = await backup();
        if (!blob) return Response.json({ error: "Sur Postgres, les sauvegardes sont celles du service managé." }, { status: 501 });
        return new Response(blob, { headers: { "content-type": "application/gzip" } });
      }
      default: return Response.json({ error: "op inconnue" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}

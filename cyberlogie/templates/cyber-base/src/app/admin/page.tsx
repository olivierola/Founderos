import { desc } from "drizzle-orm";
import { getDb } from "@/core/db";
import { auditLog, organization, user } from "@/core/db/schema";
import { requirePlatformAdmin } from "@/core/session";
import { Card, PageTitle } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Admin() {
  await requirePlatformAdmin();
  const db = getDb();
  const [users, orgs, logs] = await Promise.all([
    db.select().from(user).orderBy(desc(user.createdAt)).limit(50),
    db.select().from(organization).limit(50),
    db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(30),
  ]);
  return (
    <main className="p-8">
      <PageTitle>Administration</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Utilisateurs (${users.length})`}>{users.map((u) => <div key={u.id} className="text-sm">{u.email} {u.role === "admin" && "· admin"}</div>)}</Card>
        <Card title={`Organisations (${orgs.length})`}>{orgs.map((o) => <div key={o.id} className="text-sm">{o.name}</div>)}</Card>
        <Card title="Journal d'audit" className="lg:col-span-2">{logs.map((l) => <div key={l.id} className="font-mono text-xs">{l.createdAt.toISOString()} {l.action} {l.target}</div>)}</Card>
      </div>
    </main>
  );
}

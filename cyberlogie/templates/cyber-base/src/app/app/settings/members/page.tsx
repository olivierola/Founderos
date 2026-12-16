import { and, eq } from "drizzle-orm";
import { getDb } from "@/core/db";
import { invitation, member, user } from "@/core/db/schema";
import { can } from "@/core/permissions";
import { requireOrg } from "@/core/session";
import { Card, PageTitle } from "@/components/ui";
import { InviteForm } from "./InviteForm";

export default async function Members() {
  const ctx = await requireOrg();
  const db = getDb();
  const rows = await db.select({ id: member.id, role: member.role, name: user.name, email: user.email }).from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.organizationId, ctx.orgId));
  const pending = await db.select().from(invitation).where(and(eq(invitation.organizationId, ctx.orgId), eq(invitation.status, "pending")));
  return (
    <>
      <PageTitle>Membres</PageTitle>
      {can(ctx.role, "members.invite") && <Card className="mb-6"><InviteForm /></Card>}
      <Card>
        <table className="w-full text-sm">
          <thead className="text-left text-zinc-500"><tr><th className="pb-2">Nom</th><th>E-mail</th><th>Rôle</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id} className="border-t border-zinc-100"><td className="py-2">{r.name}</td><td>{r.email}</td><td>{r.role}</td></tr>)}</tbody>
        </table>
        {pending.length > 0 && <p className="mt-4 text-sm text-zinc-500">{pending.length} invitation(s) en attente : {pending.map((p) => p.email).join(", ")}</p>}
      </Card>
    </>
  );
}

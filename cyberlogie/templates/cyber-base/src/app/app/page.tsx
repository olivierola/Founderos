import { count, eq } from "drizzle-orm";
import { getDb } from "@/core/db";
import { member, note } from "@/core/db/schema";
import { currentPlan } from "@/core/billing";
import { getT } from "@/core/i18n";
import { requireOrg } from "@/core/session";
import { Card, PageTitle } from "@/components/ui";

export default async function Dashboard() {
  const ctx = await requireOrg();
  const t = await getT();
  const db = getDb();
  const [[members], [notes], plan] = await Promise.all([
    db.select({ n: count() }).from(member).where(eq(member.organizationId, ctx.orgId)),
    db.select({ n: count() }).from(note).where(eq(note.organizationId, ctx.orgId)),
    currentPlan(ctx.orgId),
  ]);
  return (
    <>
      <PageTitle sub={`Rôle : ${ctx.role}`}>{t("dashboard.welcome", { name: ctx.user.name })}</PageTitle>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Membres"><div className="text-2xl font-semibold">{members?.n ?? 0}</div></Card>
        <Card title="Notes"><div className="text-2xl font-semibold">{notes?.n ?? 0}</div></Card>
        <Card title="Plan"><div className="text-2xl font-semibold">{plan.name}</div></Card>
      </div>
    </>
  );
}

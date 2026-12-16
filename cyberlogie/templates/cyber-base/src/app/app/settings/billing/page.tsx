import { billingEnabled, currentPlan, PLANS } from "@/core/billing";
import { getT } from "@/core/i18n";
import { can } from "@/core/permissions";
import { requireOrg } from "@/core/session";
import { Button, Card, PageTitle } from "@/components/ui";

export default async function Billing() {
  const ctx = await requireOrg();
  const t = await getT();
  const plan = await currentPlan(ctx.orgId);
  const enabled = billingEnabled();
  const manage = can(ctx.role, "billing.manage");
  return (
    <>
      <PageTitle sub={t("billing.plan", { plan: plan.name })}>Facturation</PageTitle>
      {!enabled && <p className="mb-4 text-sm text-amber-700">{t("billing.disabled")}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {Object.values(PLANS).map((p) => (
          <Card key={p.id} title={p.name}>
            <div className="text-2xl font-semibold">{p.priceMonthly} €</div>
            <ul className="mt-2 space-y-1 text-sm text-zinc-600">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            {p.id !== "free" && p.id !== plan.id && manage && enabled && (
              <form action="/api/billing/checkout" method="post" className="mt-4"><input type="hidden" name="plan" value={p.id} /><Button type="submit">Choisir</Button></form>
            )}
            {p.id === plan.id && <div className="mt-4 text-sm font-medium">Plan actuel</div>}
          </Card>
        ))}
      </div>
      {enabled && manage && plan.id !== "free" && (
        <form action="/api/billing/portal" method="post" className="mt-6"><Button variant="ghost" type="submit">Gérer l'abonnement</Button></form>
      )}
    </>
  );
}

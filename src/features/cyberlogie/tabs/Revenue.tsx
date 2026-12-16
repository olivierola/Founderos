import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, MinusIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { cl, money, useEnvs, type Revenue } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, Empty, EnvSelect, Mono, Panel, pickEnv, SeriesBars, Stat } from "../ui";

interface StripeSetup {
  mode: "live" | "test" | "unknown" | null; secret_key: boolean; webhook_secret: boolean; webhook_url: string;
  prices: Array<{ plan: string; name: string; key: string; set: boolean }>;
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

/** Les 30 derniers jours, zéro compris. */
function last30(signups: Revenue["signups"]) {
  const map = new Map(signups.map((s) => [s.day, s.count]));
  const out: Array<{ x: string; y: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({ x: key, y: map.get(key) ?? 0 });
  }
  return out;
}

export function RevenueTab({ app, base }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const env = pickEnv(envs, chosen);
  const up = env?.status === "running";
  const rev = useQuery({ queryKey: ["cl", "revenue", env?.id], enabled: !!env && up, queryFn: () => cl<Revenue>("GET", `/environments/${env!.id}/business/revenue`), refetchInterval: 30_000 });
  const stripe = useQuery({ queryKey: ["cl", "stripe", env?.id], enabled: !!env, queryFn: () => cl<StripeSetup>("GET", `/environments/${env!.id}/business/stripe`) });
  const r = rev.data;
  const bars = useMemo(() => (r ? last30(r.signups) : []), [r]);

  return (
    <PageShell>
      <PageHeader
        title="Revenus"
        description="Ce que l'application vend : abonnements par plan, revenu mensuel, inscriptions. Lu dans la base de l'environnement, les prix dans cyber.yaml."
        actions={<EnvSelect envs={envs} value={env?.id} onChange={setChosen} include={["staging", "production"]} />}
      />
      {!env ? null : !up ? (
        <Empty>{env.name} ne tourne pas : déployez-le pour lire ses chiffres.</Empty>
      ) : rev.error ? (
        <Callout tone="warn" title="Chiffres indisponibles">{(rev.error as Error).message}</Callout>
      ) : !r ? null : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Revenu mensuel" value={money(r.mrr, r.currency)} hint={r.cancelling ? `${r.cancelling} résiliation${r.cancelling > 1 ? "s" : ""} en fin de période` : "abonnements actifs"} />
            <Stat label="Clients payants" value={r.paying} hint={`sur ${r.organizations} organisation${r.organizations > 1 ? "s" : ""}`} />
            <Stat label="Impayés" value={r.past_due} hint={r.past_due ? "paiement en échec chez Stripe" : "aucun"} />
            <Stat label="Utilisateurs" value={r.users.total} hint={`${r.users.new30} nouveaux sur 30 jours`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
            <Panel title="Inscriptions, 30 jours">
              <SeriesBars data={bars} label="Inscriptions par jour" format={dayLabel} unit="inscriptions" />
            </Panel>
            <Panel title="Plans" flush>
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-border/60 text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2 font-normal">Plan</th><th className="px-2 py-2 text-right font-normal">Prix</th><th className="px-2 py-2 text-right font-normal">Orgs</th><th className="px-4 py-2 text-right font-normal">Mensuel</th>
                  </tr>
                </thead>
                <tbody>
                  {r.plans.map((p) => (
                    <tr key={p.id} className="border-b border-border/40 last:border-0">
                      <td className="px-4 py-2">{p.name}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{p.price_monthly ? money(p.price_monthly, r.currency) : "gratuit"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{p.organizations}</td>
                      <td className="px-4 py-2 text-right font-medium tabular-nums">{money(p.mrr, r.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </div>
        </div>
      )}
      {stripe.data && (
        <Panel className="mt-4" title="Stripe" actions={<span className="text-[12px] text-muted-foreground">{stripe.data.mode === "live" ? "mode réel" : stripe.data.mode === "test" ? "mode test" : stripe.data.mode ? "clé non reconnue" : "non configuré"}</span>}>
          <ul className="space-y-1.5 text-[12.5px]">
            <Check ok={stripe.data.secret_key} label={<><Mono>STRIPE_SECRET_KEY</Mono> la clé secrète</>} />
            <Check ok={stripe.data.webhook_secret} label={<><Mono>STRIPE_WEBHOOK_SECRET</Mono> le secret du webhook</>} />
            {stripe.data.prices.map((p) => <Check key={p.key} ok={p.set} label={<><Mono>{p.key}</Mono> le prix du plan {p.name}</>} />)}
          </ul>
          <div className="mt-3 text-[12.5px] text-muted-foreground">
            Webhook à déclarer chez Stripe : <Mono className="text-foreground">{stripe.data.webhook_url}</Mono>
          </div>
          <div className="mt-1 text-[12.5px] text-muted-foreground">Les valeurs se posent dans <Link className="underline" to={`${base}/vars`}>Variables</Link>, en secret.</div>
        </Panel>
      )}
    </PageShell>
  );
}

function Check({ ok, label }: { ok: boolean; label: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className={cn("grid h-4 w-4 place-items-center rounded-full", ok ? "bg-[#0aac23]/15 text-[#0aac23]" : "bg-muted text-muted-foreground")}>
        {ok ? <CheckIcon weight="bold" className="h-2.5 w-2.5" /> : <MinusIcon weight="bold" className="h-2.5 w-2.5" />}
      </span>
      <span className="flex-1">{label}</span>
      <span className={cn("text-[11.5px]", ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>{ok ? "posée" : "manquante"}</span>
    </li>
  );
}

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, useEnvs } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, Empty, EnvSelect, field, Panel, pickEnv, Segmented, Status, useAction, useConfirm } from "../ui";

interface Org { id: string; name: string; slug: string; created_at: string; plan: string; status: string; current_period_end: string | null; cancel_at_period_end: boolean | null; members: number }
interface User { id: string; name: string | null; email: string; created_at: string; role: string | null; banned: boolean | null; email_verified: boolean | null }

type View = "orgs" | "users";

export function CustomersTab({ app }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const env = pickEnv(envs, chosen);
  const up = env?.status === "running";
  const [view, setView] = useState<View>("orgs");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, error } = useQuery({
    queryKey: ["cl", "customers", env?.id, search],
    enabled: !!env && up,
    queryFn: () => cl<{ organizations: Org[]; users: User[] }>("GET", `/environments/${env!.id}/business/customers?q=${encodeURIComponent(search)}`),
  });
  const plans = useQuery({
    queryKey: ["cl", "revenue", env?.id],
    enabled: !!env && up,
    queryFn: () => cl<{ plans: Array<{ id: string; name: string }> }>("GET", `/environments/${env!.id}/business/revenue`),
  });
  const { act, busy } = useAction();
  const [confirmNode, ask] = useConfirm();

  const admin = (body: Record<string, unknown>, done: string) => act(`${body.action}-${body.user_id ?? body.organization_id}`, () => cl("POST", `/environments/${env!.id}/business/action`, body), done);

  async function toggleBan(u: User) {
    if (u.banned) return admin({ action: "user_unban", user_id: u.id }, "Compte rétabli");
    const ok = await ask({ title: `Suspendre ${u.email} ?`, body: "Ses sessions sont fermées et il ne peut plus se connecter. L'action est notée dans le journal d'audit de l'application.", confirm: "Suspendre", danger: true });
    if (ok) await admin({ action: "user_ban", user_id: u.id, reason: "suspendu depuis Cyberlogie" }, "Compte suspendu");
  }

  return (
    <PageShell>
      {confirmNode}
      <PageHeader
        title="Clients"
        description="Les organisations et les utilisateurs de l'application. Changer un plan ou suspendre un compte passe par le noyau de l'application et reste dans son journal d'audit."
        actions={<EnvSelect envs={envs} value={env?.id} onChange={setChosen} include={["staging", "production"]} />}
      />
      {!env ? null : !up ? (
        <Empty>{env.name} ne tourne pas : déployez-le pour voir ses clients.</Empty>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented value={view} onChange={setView} options={[{ value: "orgs", label: `Organisations${data ? ` · ${data.organizations.length}` : ""}` }, { value: "users", label: `Utilisateurs${data ? ` · ${data.users.length}` : ""}` }]} />
            <div className="relative ml-auto w-full max-w-[280px]">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input className={cn(field, "pl-8")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === "orgs" ? "Nom de l'organisation" : "Nom ou e-mail"} />
            </div>
          </div>
          {error && <Callout tone="warn" title="Lecture impossible">{(error as Error).message}</Callout>}
          {data && view === "orgs" && (
            <Panel flush>
              {!data.organizations.length ? <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">Aucune organisation{search ? " pour cette recherche" : ""}.</p> : (
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border/60 text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-2 font-normal">Organisation</th><th className="px-2 py-2 font-normal">Membres</th><th className="px-2 py-2 font-normal">Abonnement</th><th className="px-2 py-2 font-normal">Créée</th><th className="px-4 py-2 text-right font-normal">Plan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.organizations.map((o) => (
                      <tr key={o.id} className="border-b border-border/40 last:border-0">
                        <td className="px-4 py-2"><div className="font-medium">{o.name}</div><div className="font-mono text-[11px] text-muted-foreground">{o.slug}</div></td>
                        <td className="px-2 py-2 tabular-nums">{o.members}</td>
                        <td className="px-2 py-2">
                          <Status value={o.status === "active" || o.status === "trialing" ? "passed" : o.status === "past_due" ? "warning" : "off"} label={o.status === "trialing" ? "essai" : o.status === "past_due" ? "impayé" : o.status === "active" ? "actif" : o.status} />
                          {o.cancel_at_period_end && <span className="ml-2 text-[11.5px] text-muted-foreground">résilié en fin de période</span>}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">{ago(o.created_at)}</td>
                        <td className="px-4 py-2 text-right">
                          <select
                            className="h-8 rounded-lg border border-border bg-background px-2 text-[12.5px]"
                            value={o.plan}
                            disabled={busy === `set_plan-${o.id}`}
                            onChange={(e) => void admin({ action: "set_plan", organization_id: o.id, plan: e.target.value }, "Plan changé")}
                          >
                            {(plans.data?.plans ?? [{ id: o.plan, name: o.plan }]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          )}
          {data && view === "users" && (
            <Panel flush>
              {!data.users.length ? <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">Aucun utilisateur{search ? " pour cette recherche" : ""}.</p> : (
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border/60 text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-2 font-normal">Utilisateur</th><th className="px-2 py-2 font-normal">Rôle</th><th className="px-2 py-2 font-normal">E-mail</th><th className="px-2 py-2 font-normal">Inscrit</th><th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((u) => (
                      <tr key={u.id} className={cn("border-b border-border/40 last:border-0", u.banned && "text-muted-foreground")}>
                        <td className="px-4 py-2"><div className="font-medium">{u.name || u.email.split("@")[0]}</div><div className="text-[11.5px] text-muted-foreground">{u.email}</div></td>
                        <td className="px-2 py-2">{u.role === "admin" ? "admin" : "membre"}</td>
                        <td className="px-2 py-2">{u.banned ? <Status value="failed" label="suspendu" /> : u.email_verified ? <Status value="passed" label="vérifié" /> : <Status value="pending" label="à vérifier" />}</td>
                        <td className="px-2 py-2 text-muted-foreground">{ago(u.created_at)}</td>
                        <td className="px-4 py-2 text-right">
                          <Button size="sm" variant="ghost" disabled={busy === `user_ban-${u.id}` || busy === `user_unban-${u.id}`} onClick={() => void toggleBan(u)}>{u.banned ? "Rétablir" : "Suspendre"}</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          )}
        </div>
      )}
    </PageShell>
  );
}

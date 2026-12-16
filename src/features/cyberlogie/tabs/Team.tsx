import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cl, ROLE_LABEL, TASK_LABEL, useApp, useTeamStats, type Role } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { AgentFace, Empty, field, Panel, Status, useAction } from "../ui";

const pct = (v: number | null) => (v === null ? "–" : `${v} %`);

export function TeamTab({ app, base, workspaceId }: TabProps) {
  const { data } = useApp(app.id);
  const { data: stats } = useTeamStats(app.id);
  const { act, busy } = useAction();
  const { data: agents } = useQuery({ queryKey: ["cl", "agents", workspaceId], queryFn: () => cl<{ agents: Array<{ id: string; name: string; avatar_emoji: string | null; avatar_url?: string | null; description: string | null }> }>("GET", `/agents?workspace_id=${workspaceId}`).then((r) => r.agents) });
  const [team, setTeam] = useState<Array<{ agent_id: string; role: Role }>>([]);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (data) setTeam(data.team.map((m) => ({ agent_id: m.agent_id, role: m.role }))); }, [data]);
  const missing = (["product", "fullstack", "reviewer"] as Role[]).filter((r) => !team.some((m) => m.role === r));

  return (
    <PageShell>
      <PageHeader
        title="Agents"
        description="Les agents de Cyberpo qui construisent cette application. Une tâche va à l'agent de son rôle, avec sa connexion, ses modèles et ses consignes ; chaque travail apparaît dans ses runs."
        actions={!editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Composer l'équipe</Button>}
      />
      <div className="space-y-4">
        {editing && (
          <Panel title="Composition" actions={<Button size="sm" variant="ghost" onClick={() => { setEditing(false); if (data) setTeam(data.team.map((m) => ({ agent_id: m.agent_id, role: m.role }))); }}>Annuler</Button>}>
            <div className="space-y-2">
              {team.map((m, i) => (
                <div key={i} className="flex gap-2">
                  <select className={field} value={m.agent_id} onChange={(e) => setTeam(team.map((x, j) => j === i ? { ...x, agent_id: e.target.value } : x))} aria-label="Agent">
                    {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <select className={`${field} w-44`} value={m.role} onChange={(e) => setTeam(team.map((x, j) => j === i ? { ...x, role: e.target.value as Role } : x))} aria-label="Rôle">
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                  <Button variant="ghost" size="icon" aria-label="Retirer" onClick={() => setTeam(team.filter((_, j) => j !== i))}><XIcon className="h-4 w-4" /></Button>
                </div>
              ))}
              {missing.length > 0 && (
                <p className="pt-1 text-[12px] text-muted-foreground">
                  Sans {missing.map((r) => ROLE_LABEL[r].toLowerCase()).join(", ")} : {missing.includes("product") ? "le Pilote et les specs prennent l'architecte ou le premier agent. " : ""}{missing.includes("reviewer") ? "la relecture prend l'architecte ou la QA. " : ""}
                </p>
              )}
              <div className="flex gap-2 pt-2">
                {agents && agents.length > 0 && <Button variant="outline" size="sm" onClick={() => setTeam([...team, { agent_id: agents[0].id, role: missing[0] ?? "fullstack" }])}><PlusIcon className="h-3.5 w-3.5" />Ajouter</Button>}
                <Button size="sm" className="ml-auto" disabled={busy === "save"} onClick={async () => { if (await act("save", () => cl("PUT", `/apps/${app.id}/team`, { agents: team }), "Équipe enregistrée")) setEditing(false); }}>Enregistrer</Button>
              </div>
            </div>
          </Panel>
        )}
        {!stats ? null : !stats.length ? (
          <Empty action={<Button size="sm" onClick={() => setEditing(true)}>Composer l'équipe</Button>}>Aucun agent sur cette application. Choisissez au moins un agent produit et un agent full-stack parmi ceux de Cyberpo.</Empty>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {stats.map((m) => (
              <section key={`${m.agent_id}-${m.role}`} className="rounded-xl border border-border/70 bg-card p-4">
                <div className="flex items-center gap-3">
                  <AgentFace agent={m.agent} className="h-10 w-10" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium">{m.agent?.name ?? "Agent"}</div>
                    <div className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{ROLE_LABEL[m.role]}</div>
                  </div>
                </div>
                <div className="mt-3 min-h-[38px] text-[12.5px]">
                  {m.current ? (
                    <Link to={`${base}/tasks/${m.current.id}`} className="flex items-center gap-2 hover:text-foreground">
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" />
                      <span className="min-w-0 flex-1 truncate">{m.current.title}</span>
                      <Status value={m.current.status} label={TASK_LABEL[m.current.status]} />
                    </Link>
                  ) : <span className="text-muted-foreground">Disponible</span>}
                </div>
                <dl className="mt-2 grid grid-cols-4 gap-2 border-t border-border/60 pt-3">
                  <Fig label="Tâches" value={m.tasks} />
                  <Fig label="Fusion" value={pct(m.merge_rate)} title="Part des tâches terminées qui ont été fusionnées" />
                  <Fig label="1er coup" value={pct(m.first_pass)} title="Part des tâches fusionnées sans reprise" />
                  <Fig label="Durée" value={m.median_minutes === null ? "–" : `${m.median_minutes} min`} title="Durée médiane d'une tâche" />
                </dl>
                {m.cost_usd > 0 && <div className="mt-2 text-right text-[11.5px] text-muted-foreground">{m.cost_usd.toFixed(2)} $ de modèle</div>}
              </section>
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

function Fig({ label, value, title }: { label: string; value: React.ReactNode; title?: string }) {
  return (
    <div title={title}>
      <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[14px] font-medium tabular-nums">{value}</dd>
    </div>
  );
}

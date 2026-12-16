import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { cl, ROLE_LABEL, TASK_LABEL, ago, useApp, useTasks, type Spec } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { AgentFace, area, Callout, Empty, Panel, Status, useAction } from "../ui";
import { agentOf } from "./Tasks";

export function SpecTab({ app }: TabProps) {
  const { act, busy } = useAction();
  const [brief, setBrief] = useState("");
  const { data: specs } = useQuery({
    queryKey: ["cl", "specs", app.id],
    queryFn: () => cl<{ specs: Spec[] }>("GET", `/apps/${app.id}/specs`).then((r) => r.specs),
    refetchInterval: (q) => (q.state.data ?? []).some((s) => s.status === "drafting") ? 2500 : false,
  });
  const { data: tasks } = useTasks(app.id);
  const [open, setOpen] = useState<string | null>(null);
  const current = specs?.find((s) => s.id === open) ?? specs?.[0];
  const specTasks = (tasks ?? []).filter((t) => t.spec_id === current?.id).sort((a, b) => a.position - b.position);
  const drafts = specTasks.filter((t) => t.status === "draft");
  const { data: appData } = useApp(app.id);
  const product = appData?.team.find((m) => m.role === "product")?.agent ?? appData?.team.find((m) => m.role === "architect")?.agent;
  const indexOf = new Map(specTasks.map((t, i) => [t.id, i + 1]));

  return (
    <PageShell>
      <PageHeader title="Spec" description={`Décrivez ce que vous voulez. ${product?.name ?? "L'agent produit"} écrit la spec et la découpe en tâches ordonnées ; vous la validez, l'équipe s'y met.`} />
      <Panel className="mb-5">
        <textarea className={area} rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Ex. : gérer les clients et leurs devis, avec un statut (brouillon, envoyé, accepté) et un PDF par devis." />
        <div className="mt-3 flex justify-end">
          <Button disabled={!brief.trim() || busy === "spec" || app.status !== "ready"} onClick={async () => { if (await act("spec", () => cl("POST", `/apps/${app.id}/specs`, { brief }))) setBrief(""); }}>
            {busy === "spec" ? "Envoi…" : "Rédiger la spec"}
          </Button>
        </div>
      </Panel>
      {!specs?.length ? <Empty>Aucune spec pour l'instant.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <div className="space-y-1">
            {specs.map((s) => (
              <button key={s.id} onClick={() => setOpen(s.id)} className={`w-full rounded-lg px-3 py-2 text-left text-[13px] ${current?.id === s.id ? "bg-accent" : "hover:bg-accent/50"}`}>
                <div className="line-clamp-2">{s.brief}</div>
                <div className="mt-1 flex items-center gap-2"><Status value={s.status} /><span className="text-[11.5px] text-muted-foreground">{ago(s.created_at)}</span></div>
              </button>
            ))}
          </div>
          {current && (
            <div className="space-y-4">
              {current.status === "drafting" && <Callout title={<span className="inline-flex items-center gap-2"><AgentFace agent={product} className="h-5 w-5" /><span className="animate-pulse">{product?.name ?? "L'agent produit"} rédige la spec…</span></span>} />}
              {current.status === "failed" && <Callout tone="danger" title="La rédaction a échoué">{current.error}</Callout>}
              {current.status === "ready" && drafts.length > 0 && (
                <Callout title="Spec prête">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1">Relisez-la, retirez les tâches inutiles, puis validez : les {drafts.length} tâches partent dans l'ordre, chacune après celles dont elle dépend.</span>
                    <Button size="sm" disabled={busy === "approve"} onClick={() => act("approve", () => cl("POST", `/specs/${current.id}/approve`, {}), "Spec validée, l'équipe s'y met")}>Valider la spec et lancer</Button>
                  </div>
                </Callout>
              )}
              {current.content && <Panel title="La spec"><div className="prose prose-sm max-w-none dark:prose-invert"><AgentMarkdown content={current.content} /></div></Panel>}
              {specTasks.length > 0 && (
                <Panel title={`Tâches (${specTasks.length})`} actions={current.approved_at ? <span className="text-[12px] text-muted-foreground">validée {ago(current.approved_at)}</span> : undefined}>
                  {specTasks.map((t, i) => (
                    <div key={t.id} className="flex items-start gap-3 border-b border-border/50 py-2.5 last:border-0">
                      <span className="mt-0.5 font-mono text-[11px] text-muted-foreground">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-medium">{t.title}</div>
                        <p className="mt-0.5 line-clamp-3 text-[12.5px] text-muted-foreground">{t.prompt}</p>
                        {t.depends_on.length > 0 && <p className="mt-1 text-[11.5px] text-muted-foreground">après {t.depends_on.map((d) => indexOf.get(d)).filter(Boolean).map((n) => `n° ${n}`).join(", ")}</p>}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground"><AgentFace agent={agentOf(t, appData?.team)} className="h-5 w-5" />{ROLE_LABEL[t.role]}</span>
                      {t.status === "draft" ? (
                        <Button size="sm" variant="ghost" disabled={busy === t.id} onClick={() => act(t.id, () => cl("POST", `/tasks/${t.id}/cancel`, {}), "Tâche retirée")}>Retirer</Button>
                      ) : <Status value={t.status} label={TASK_LABEL[t.status]} />}
                    </div>
                  ))}
                </Panel>
              )}
            </div>
          )}
        </div>
      )}
    </PageShell>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightIcon, CheckIcon, GitBranchIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cl, shortSha, ago, useCiRuns, useDelivery, useEnvs, type Delivery, type DoraLevel } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Panel, Segmented, SeriesBars, Status, useAction, useConfirm } from "../ui";

// Livraison : la vue CI/CD d'une application. Le flux de main vers la
// production (ce qui attend d'être publié), les quatre mesures DORA, la
// santé de la CI et ses étapes.

const LEVEL: Record<Exclude<DoraLevel, null>, { label: string; dot: string }> = {
  elite: { label: "Élite", dot: "bg-[#0aac23]" },
  high: { label: "Haut", dot: "bg-[#0aac23]" },
  medium: { label: "Moyen", dot: "bg-amber-500" },
  low: { label: "Bas", dot: "bg-[#dc3c3d]" },
};

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

function duration(hours: number | null): string {
  if (hours === null) return "–";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours / 24)} j`;
}

export function DeliveryTab({ app, base }: TabProps) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const { data } = useDelivery(app.id, Number(days));
  const { data: runs } = useCiRuns(app.id);

  return (
    <PageShell>
      <PageHeader
        title="Livraison"
        description="De la tâche fusionnée à la production : ce qui attend d'être publié, la cadence et la qualité des livraisons, la santé de la CI."
        actions={<Segmented value={days} onChange={setDays} options={[{ value: "7", label: "7 j" }, { value: "30", label: "30 j" }, { value: "90", label: "90 j" }]} />}
      />
      {!data ? null : (
        <div className="space-y-5">
          <Flow app={app} base={base} data={data} lastCi={runs?.[0]} />

          <div>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="text-[14px] font-medium">Les quatre mesures DORA</h2>
              <span className="text-[12px] text-muted-foreground">sur {data.target ?? "la production"}, {data.window} jours</span>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Dora label="Fréquence de déploiement" value={data.dora.frequency.total ? `${data.dora.frequency.per_week} / sem.` : "–"} hint={`${data.dora.frequency.total} déploiement${data.dora.frequency.total > 1 ? "s" : ""} réussi${data.dora.frequency.total > 1 ? "s" : ""}`} level={data.dora.frequency.level} />
              <Dora label="Délai de mise en production" value={duration(data.dora.lead_time.hours)} hint={data.dora.lead_time.samples ? `médiane sur ${data.dora.lead_time.samples} tâche${data.dora.lead_time.samples > 1 ? "s" : ""}, du début du code à la mise en ligne` : "aucune tâche encore en ligne"} level={data.dora.lead_time.level} />
              <Dora label="Taux d'échec des changements" value={data.dora.change_failure.percent === null ? "–" : `${data.dora.change_failure.percent} %`} hint={`${data.dora.change_failure.failures} échec${data.dora.change_failure.failures > 1 ? "s" : ""} ou retour arrière sur ${data.dora.change_failure.total}`} level={data.dora.change_failure.level} />
              <Dora label="Temps de rétablissement" value={data.dora.restore.minutes === null ? "–" : duration(data.dora.restore.minutes / 60)} hint={data.dora.restore.samples ? `médiane sur ${data.dora.restore.samples} incident${data.dora.restore.samples > 1 ? "s" : ""}` : "aucun déploiement en échec"} level={data.dora.restore.level} />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Déploiements réussis par jour">
              <SeriesBars data={data.deploys.map((d) => ({ x: d.day, y: d.count }))} label="Déploiements réussis par jour" format={day} unit="déploiement(s)" />
            </Panel>
            <Panel title={<span>CI <span className="font-normal text-muted-foreground">· {data.ci.success_rate === null ? "aucun run" : `${data.ci.success_rate} % vertes`}{data.ci.median_seconds !== null ? `, ${Math.round(data.ci.median_seconds / 6) / 10} min en médiane` : ""}</span></span>}
              actions={<Link to={`${base}/ci`} className="text-[12.5px] text-muted-foreground hover:text-foreground">Pipelines</Link>}>
              <SeriesBars data={data.ci.series.map((d) => ({ x: d.day, y: d.passed + d.failed, detail: d.failed ? `${d.passed} vertes, ${d.failed} rouges` : d.passed ? "toutes vertes" : undefined }))} label="Runs de CI par jour" format={day} unit="run(s)" />
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Panel title="Étapes de la CI" flush>
              <Steps steps={data.ci.steps} />
              {data.ci.flaky > 0 && <p className="border-t border-border/60 px-4 py-2.5 text-[12.5px] text-amber-700 dark:text-amber-400">{data.ci.flaky} commit{data.ci.flaky > 1 ? "s ont" : " a"} eu une CI verte et une rouge : un test instable à regarder.</p>}
            </Panel>
            <Panel title="Le travail des agents">
              <dl className="space-y-3 text-[13px]">
                <Row label="Tâches fusionnées" value={String(data.tasks.merged)} />
                <Row label="Acceptées du premier coup" value={data.tasks.first_pass === null ? "–" : `${data.tasks.first_pass} %`} />
                <Row label="Durée médiane d'une tâche" value={duration(data.tasks.cycle_hours)} />
                <Row label="Runs de CI" value={`${data.ci.passed} vertes, ${data.ci.failed} rouges`} />
              </dl>
            </Panel>
          </div>
        </div>
      )}
    </PageShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex items-baseline justify-between gap-4"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>;
}

function Dora({ label, value, hint, level }: { label: string; value: string; hint: string; level: DoraLevel }) {
  return (
    <div className="rounded-xl border border-border/70 bg-card px-4 py-3.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{label}</span>
        {level && <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium"><span className={cn("h-1.5 w-1.5 rounded-full", LEVEL[level].dot)} />{LEVEL[level].label}</span>}
      </div>
      <div className="mt-1.5 text-[24px] font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{hint}</div>
    </div>
  );
}

function Steps({ steps }: { steps: Delivery["ci"]["steps"] }) {
  if (!steps.length) return <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Pas encore de run terminé.</p>;
  const max = Math.max(...steps.map((s) => s.avg_seconds ?? 0), 1);
  return (
    <table className="w-full text-[12.5px]">
      <thead className="text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
        <tr><th className="px-4 py-2 font-normal">Étape</th><th className="px-2 py-2 font-normal">Durée moyenne</th><th className="px-2 py-2 text-right font-normal">Échecs</th><th className="px-4 py-2 text-right font-normal">Cache</th></tr>
      </thead>
      <tbody>
        {steps.map((s) => (
          <tr key={s.name} className="border-t border-border/50">
            <td className="px-4 py-2 font-medium">{s.name}</td>
            <td className="px-2 py-2">
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-[#257de0] dark:bg-[#338ced]" style={{ width: `${((s.avg_seconds ?? 0) / max) * 100}%` }} /></div>
                <span className="tabular-nums text-muted-foreground">{s.avg_seconds === null ? "–" : `${s.avg_seconds} s`}</span>
              </div>
            </td>
            <td className={cn("px-2 py-2 text-right tabular-nums", s.failures ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>{s.failures}/{s.runs}</td>
            <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{s.cached}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** main → staging → production : où en est chaque environnement, et ce qu'il lui manque. */
function Flow({ app, base, data, lastCi }: { app: TabProps["app"]; base: string; data: Delivery; lastCi?: { status: string; created_at: string; id: string } }) {
  const { data: envs } = useEnvs(app.id);
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  async function publish(name: string) {
    const env = envs?.find((e) => e.name === name);
    if (!env) return;
    if (env.kind === "production" && !(await ask({ title: "Publier main en production ?", body: env.requires_approval ? "Le déploiement attendra votre validation." : "La bascule se fait dès le build terminé.", confirm: "Publier" }))) return;
    await act(`p-${env.id}`, () => cl("POST", `/environments/${env.id}/deploy`, {}), `Publication en ${env.name} demandée`);
  }
  return (
    <div className="grid gap-2 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
      {dialog}
      <div className="rounded-xl border border-border/70 bg-card p-4">
        <div className="flex items-center gap-2 text-[13px] font-medium"><GitBranchIcon className="h-4 w-4 text-muted-foreground" />{app.default_branch}</div>
        <div className="mt-2 font-mono text-[12.5px]">{shortSha(data.flow.head) || "–"}</div>
        <div className="mt-3 flex items-center gap-2 text-[12px] text-muted-foreground">
          {lastCi ? <><Status value={lastCi.status} /><Link to={`${base}/ci/${lastCi.id}`} className="hover:text-foreground">dernière CI {ago(lastCi.created_at)}</Link></> : "pas encore de CI"}
        </div>
      </div>
      {data.flow.envs.map((e) => (
        <FlowNode key={e.env} e={e} onPublish={() => void publish(e.env)} busy={!!busy} base={base} />
      ))}
    </div>
  );
}

function FlowNode({ e, onPublish, busy, base }: { e: Delivery["flow"]["envs"][number]; onPublish: () => void; busy: boolean; base: string }) {
  const upToDate = e.behind === 0;
  return (
    <>
      <div className="hidden items-center lg:flex"><ArrowRightIcon className="h-4 w-4 text-muted-foreground/60" /></div>
      <div className={cn("rounded-xl border bg-card p-4", e.behind ? "border-amber-500/40" : "border-border/70")}>
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", e.status === "running" ? "bg-[#0aac23]" : e.status === "failed" ? "bg-[#dc3c3d]" : "bg-muted-foreground/40")} />
          <Link to={`${base}/deploy`} className="text-[13px] font-medium capitalize hover:underline">{e.env}</Link>
          <span className="ml-auto font-mono text-[12px] text-muted-foreground">{shortSha(e.sha) || "jamais publié"}</span>
        </div>
        <div className="mt-2 text-[12.5px]">
          {upToDate ? <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400"><CheckIcon weight="bold" className="h-3.5 w-3.5" />À jour avec main</span>
            : e.behind ? <span className="text-amber-700 dark:text-amber-400">{e.behind}{e.behind >= 50 ? "+" : ""} commit{e.behind > 1 ? "s" : ""} en attente</span>
              : <span className="text-muted-foreground">{e.sha ? "Écart inconnu" : "Rien en ligne"}</span>}
          {e.since && <span className="text-muted-foreground"> · depuis {ago(e.since)}</span>}
        </div>
        {e.pending.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[12px] text-muted-foreground">
            {e.pending.slice(0, 3).map((c) => <li key={c.sha} className="truncate"><span className="font-mono">{shortSha(c.sha)}</span> {c.subject}</li>)}
          </ul>
        )}
        {!upToDate && <Button size="sm" variant="outline" className="mt-3" disabled={busy} onClick={onPublish}>Publier main</Button>}
      </div>
    </>
  );
}

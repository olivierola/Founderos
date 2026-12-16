import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { WrenchIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { ago, cl, fixTask, useEnvs, type Observability, type TrafficBucket } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Empty, EnvSelect, HealthStrip, LogBox, Mono, Panel, pickEnv, Segmented, SeriesBars, Stat, useAction } from "../ui";

type Range = "60" | "360" | "1440";
const RANGES: Array<{ value: Range; label: string }> = [{ value: "60", label: "1 h" }, { value: "360", label: "6 h" }, { value: "1440", label: "24 h" }];
const STEP: Record<Range, number> = { "60": 1, "360": 5, "1440": 20 };
const MINUTE = 60_000;

const hhmm = (t: number) => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** Des barres régulières : les minutes sans requête comptent zéro, regroupées par pas. */
function buckets(series: TrafficBucket[], minutes: number, step: number) {
  const size = step * MINUTE;
  const end = Math.floor(Date.now() / size) * size;
  const start = end - Math.ceil(minutes / step) * size + size;
  const map = new Map<number, { n: number; s5: number; ms: number }>();
  for (const b of series) {
    const k = Math.floor(b.t / size) * size;
    const m = map.get(k) ?? { n: 0, s5: 0, ms: 0 };
    m.n += b.n; m.s5 += b.s5; m.ms += b.ms;
    map.set(k, m);
  }
  const out: Array<{ x: string; y: number; detail?: string }> = [];
  for (let t = start; t <= end; t += size) {
    const m = map.get(t);
    out.push({
      x: String(t), y: m?.n ?? 0,
      detail: m?.n ? [m.s5 ? `${m.s5} en erreur 5xx` : null, `${Math.round(m.ms / m.n)} ms en moyenne`].filter(Boolean).join(" · ") : undefined,
    });
  }
  return out;
}

export function ObservabilityTab({ app, base }: TabProps) {
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const { data: envs } = useEnvs(app.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const [range, setRange] = useState<Range>("60");
  const env = pickEnv(envs, chosen);
  const { data } = useQuery({
    queryKey: ["cl", "observe", env?.id, range],
    enabled: !!env,
    queryFn: () => cl<Observability>("GET", `/environments/${env!.id}/observability?minutes=${range}`),
    refetchInterval: 15_000,
  });
  const bars = useMemo(() => (data ? buckets(data.traffic.series, Number(range), STEP[range]) : []), [data, range]);
  const t = data?.traffic.total;
  const errRate = t?.requests ? Math.round((t.errors5xx / t.requests) * 1000) / 10 : null;

  async function fix(e: Observability["errors"][number]) {
    const r = await act(`fix-${e.message}`, () => fixTask(app.id, `Corriger : ${e.message.slice(0, 120)}`,
      `Cette erreur revient ${e.count} fois dans le journal de ${env?.name}. Trouve la cause, corrige-la et ajoute un test qui la reproduit.\n\nMessage regroupé :\n${e.message}\n\nExemple complet :\n${e.sample}`), "Tâche de correction créée");
    if (r) navigate(`${base}/tasks/${r.task.id}`);
  }

  return (
    <PageShell>
      <PageHeader
        title="Tableau de bord"
        description="Le trafic vu par le proxy de Cyberlogie, un contrôle de santé par minute sur /api/health, et les erreurs du journal regroupées."
        actions={<div className="flex items-center gap-2"><Segmented value={range} options={RANGES} onChange={setRange} /><EnvSelect envs={envs} value={env?.id} onChange={setChosen} /></div>}
      />
      {!env ? null : !data ? null : (
        <div className="space-y-4">
          {!data.runtime.running && env.kind !== "preview" && !env.url?.startsWith("https://") && (
            <Empty>{env.name} ne tourne pas : déployez-le pour voir son trafic et sa santé.</Empty>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Requêtes" value={t?.requests.toLocaleString("fr-FR") ?? 0} hint={`sur ${RANGES.find((r) => r.value === range)?.label}`} />
            <Stat label="Erreurs 5xx" value={t?.errors5xx ?? 0} hint={errRate === null ? "aucune requête" : `${errRate} % des requêtes`} />
            <Stat label="Temps moyen" value={t?.avgMs === null || t?.avgMs === undefined ? "–" : `${t.avgMs} ms`} hint={data.latency?.p95 != null ? `santé : p50 ${data.latency.p50} ms, p95 ${data.latency.p95} ms` : t?.errors4xx ? `${t.errors4xx} réponses 4xx` : undefined} />
            <Stat label="Disponibilité 24 h" value={data.health.uptime === null ? "–" : `${data.health.uptime} %`} hint={data.health.last ? `dernier contrôle ${data.health.last.ok ? `OK en ${data.health.last.ms} ms` : "en échec"}` : "pas encore de contrôle"} />
          </div>
          <Panel title="Requêtes" actions={<Mono className="text-muted-foreground">{data.host}</Mono>}>
            <SeriesBars data={bars} label="Requêtes par intervalle" format={(x) => hhmm(Number(x))} unit={STEP[range] === 1 ? "requêtes / min" : `requêtes / ${STEP[range]} min`} height={180} />
          </Panel>
          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <Panel title="Santé">
              <HealthStrip checks={data.health.series} />
            </Panel>
            <Panel title="Incidents 24 h" flush>
              {!(data.incidents ?? []).length ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Aucun incident.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {(data.incidents ?? []).map((i) => (
                    <li key={i.start} className="flex items-center gap-3 px-4 py-2.5 text-[12.5px]">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${i.end ? "bg-muted-foreground/50" : "animate-pulse bg-[#dc3c3d]"}`} />
                      <span className="min-w-0 flex-1">{i.end ? "Résolu" : "En cours"} · {i.status ? `HTTP ${i.status}` : "injoignable"}</span>
                      <span className="text-muted-foreground">{i.checks} min · {ago(new Date(i.start).toISOString())}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <Panel title="Erreurs" flush>
            {!data.errors.length ? (
              <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Aucune erreur dans le journal.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {data.errors.map((e) => (
                  <li key={e.message} className="px-4 py-3">
                    <details>
                      <summary className="flex cursor-pointer list-none items-baseline gap-3">
                        <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-muted-foreground">{e.count}×</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{e.message}</span>
                      </summary>
                      <LogBox text={e.sample} className="mt-2" />
                      <div className="mt-2 flex justify-end">
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void fix(e)}><WrenchIcon className="h-3.5 w-3.5" />Corriger avec un agent</Button>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </PageShell>
  );
}

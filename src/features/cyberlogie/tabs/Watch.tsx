import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowClockwiseIcon, ArrowRightIcon, ArrowSquareOutIcon, WrenchIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, fixTask, shortSha, type Watch, type WatchSeverity } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, Empty, Panel, Segmented, Stat, useAction } from "../ui";

// La veille : ce qui se publie dans le monde et touche CETTE application.
// Les avis de sécurité (OSV : GitHub Advisories, NVD…) sur les versions
// exactes installées, les dépendances en retard, la fin de vie du runtime,
// les nouvelles versions du template. Tout se confie à un agent.

const SEV: Record<WatchSeverity, { label: string; dot: string }> = {
  critical: { label: "Critique", dot: "bg-[#dc3c3d]" },
  high: { label: "Élevée", dot: "bg-[#e5711a]" },
  medium: { label: "Moyenne", dot: "bg-[#e0a800]" },
  low: { label: "Faible", dot: "bg-muted-foreground/60" },
  unknown: { label: "Non notée", dot: "bg-muted-foreground/30" },
};
const GAP = { major: "Majeure", minor: "Mineure", patch: "Correctif" } as const;

export function WatchTab({ app, base }: TabProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const [scope, setScope] = useState<"prod" | "all">("prod");
  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ["cl", "watch", app.id],
    enabled: app.status === "ready",
    queryFn: () => cl<Watch>("GET", `/apps/${app.id}/watch`),
    staleTime: 10 * 60_000, retry: false,
  });
  async function refresh() {
    const fresh = await cl<Watch>("GET", `/apps/${app.id}/watch?refresh=1`).catch(() => null);
    if (fresh) qc.setQueryData(["cl", "watch", app.id], fresh);
  }
  async function give(title: string, prompt: string) {
    const r = await act(title, () => fixTask(app.id, title, prompt, "devops"), "Confié à un agent");
    if (r) navigate(`${base}/tasks/${r.task.id}`);
  }

  const advisories = (data?.advisories ?? []).filter((a) => scope === "all" || a.packages.some((p) => !p.dev));
  const urgent = (data?.advisories ?? []).filter((a) => (a.severity === "critical" || a.severity === "high") && a.packages.some((p) => !p.dev)).length;
  const majors = (data?.outdated ?? []).filter((o) => o.gap === "major").length;
  const easy = (data?.outdated ?? []).filter((o) => o.gap !== "major" && !o.deprecated);

  return (
    <PageShell>
      <PageHeader
        title="Veille"
        description="Les vulnérabilités publiées et les nouvelles versions qui concernent les paquets exacts de cette application, sur main."
        actions={<>
          {data && <span className="text-[12px] text-muted-foreground">Lue {ago(data.checked_at)} sur <span className="font-mono">{shortSha(data.sha)}</span></span>}
          <Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refresh()}><ArrowClockwiseIcon className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />Relire</Button>
        </>}
      />
      {app.status !== "ready" ? <Empty>L'application se prépare.</Empty> : isLoading ? <Empty>Lecture des avis publiés pour chaque paquet installé…</Empty> : isError ? <Empty>{(error as Error).message}</Empty> : !data ? null : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Avis en production" value={<span className={urgent ? "text-[#dc3c3d]" : undefined}>{data.advisories.filter((a) => a.packages.some((p) => !p.dev)).length}</span>} hint={urgent ? `${urgent} critique${urgent > 1 ? "s" : ""} ou élevé${urgent > 1 ? "s" : ""}` : "rien de critique"} />
            <Stat label="Paquets surveillés" value={data.packages.total.toLocaleString("fr-FR")} hint={`${data.packages.direct} directs, ${data.packages.production} en production`} />
            <Stat label="Versions en retard" value={data.outdated.length} hint={majors ? `${majors} majeure${majors > 1 ? "s" : ""}` : "aucune majeure"} />
            <Stat label="Runtime" value={data.runtime?.name ?? "–"} hint={data.runtime?.days_left == null ? undefined : data.runtime.days_left < 0 ? "fin de vie dépassée" : `fin de vie dans ${data.runtime.days_left} jours`} />
          </div>

          {data.runtime && data.runtime.days_left !== null && data.runtime.days_left < 180 && (
            <Callout tone={data.runtime.days_left < 0 ? "danger" : "warn"} title={`${data.runtime.name} arrive en fin de vie le ${new Date(data.runtime.eol!).toLocaleDateString("fr-FR")}`}>
              Plus de correctifs de sécurité ensuite. La montée de version se fait par le template (Réglages › Application).
            </Callout>
          )}
          {data.template.upgradable && (
            <Callout title={`Cyber Base ${data.template.latest} est disponible (vous êtes en ${data.template.current})`}>
              <Link to={`${base}/settings`} className="inline-flex items-center gap-1 underline">Voir les notes et mettre à jour <ArrowRightIcon className="h-3 w-3" /></Link>
            </Callout>
          )}

          <Panel flush
            title={<span>Avis de sécurité <span className="font-normal text-muted-foreground">{advisories.length}</span></span>}
            actions={<Segmented value={scope} onChange={setScope} options={[{ value: "prod", label: "Production" }, { value: "all", label: "Avec le développement" }]} />}>
            {data.advisories_error ? <p className="px-4 py-6 text-center text-[12.5px] text-red-700 dark:text-red-400">Base OSV injoignable : {data.advisories_error}</p>
              : !advisories.length ? <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">Aucun avis publié ne touche ces versions.</p> : (
                <ul className="divide-y divide-border/60">
                  {advisories.map((a) => {
                    const fixable = a.packages.find((p) => p.fixed);
                    return (
                      <li key={a.id} className="px-4 py-3">
                        <div className="flex items-start gap-3">
                          <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", SEV[a.severity].dot)} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium leading-snug">{a.summary}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
                              <span>{SEV[a.severity].label}</span>
                              <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono hover:text-foreground">{a.id}<ArrowSquareOutIcon className="h-3 w-3" /></a>
                              {a.aliases.filter((x) => x.startsWith("CVE")).slice(0, 2).map((x) => <span key={x} className="font-mono">{x}</span>)}
                              {a.published && <span>publié {ago(a.published)}</span>}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {a.packages.map((p) => (
                                <span key={`${p.name}@${p.version}`} className="rounded-md border border-border/80 px-1.5 py-0.5 font-mono text-[11.5px]">
                                  {p.name} {p.version}{p.fixed && <span className="text-emerald-700 dark:text-emerald-400"> → {p.fixed}</span>}{p.dev && <span className="text-muted-foreground"> · dev</span>}{!p.direct && <span className="text-muted-foreground"> · transitive</span>}
                                </span>
                              ))}
                            </div>
                          </div>
                          <Button size="sm" variant="outline" disabled={busy !== null || !fixable} title={fixable ? undefined : "Pas encore de version corrigée"}
                            onClick={() => void give(`Sécurité : corriger ${a.id}`, `L'avis ${a.id}${a.aliases.length ? ` (${a.aliases.join(", ")})` : ""} touche ${a.packages.map((p) => `${p.name}@${p.version}${p.fixed ? `, corrigé en ${p.fixed}` : ""}${p.direct ? "" : " (dépendance transitive)"}`).join(" ; ")}.\n${a.summary}\n\nMets à jour vers la version corrigée : directement pour une dépendance directe, par un override npm pour une transitive. Régénère package-lock.json, puis vérifie typecheck, tests et build. Ne touche pas au noyau verrouillé.`)}>
                            <WrenchIcon className="h-3.5 w-3.5" />Corriger
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
          </Panel>

          <Panel flush
            title={<span>Versions en retard <span className="font-normal text-muted-foreground">{data.outdated.length}</span></span>}
            actions={easy.length > 0 && (
              <Button size="sm" variant="outline" disabled={busy !== null}
                onClick={() => void give(`Mettre à jour ${easy.length} dépendance${easy.length > 1 ? "s" : ""} (mineures et correctifs)`, `Mets à jour ces dépendances directes vers leur dernière version (sans changement de version majeure) :\n${easy.map((o) => `- ${o.name} ${o.current} → ${o.latest}`).join("\n")}\n\nRégénère package-lock.json, lis les notes de version en cas de doute, et vérifie typecheck, tests et build.`)}>
                Tout mettre à jour sauf les majeures
              </Button>
            )}>
            {data.outdated_error ? <p className="px-4 py-6 text-center text-[12.5px] text-red-700 dark:text-red-400">{data.outdated_error}</p>
              : !data.outdated.length ? <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">Toutes les dépendances directes sont à jour.</p> : (
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {data.outdated.map((o) => (
                      <tr key={o.name} className="border-b border-border/50 last:border-0">
                        <td className="px-4 py-2 font-mono">{o.name}{o.dev && <span className="ml-1.5 font-sans text-[11px] text-muted-foreground">dev</span>}</td>
                        <td className="px-2 py-2 font-mono text-muted-foreground">{o.current} <span className="text-foreground">→ {o.latest}</span></td>
                        <td className="px-2 py-2"><span className={cn("rounded-full px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wide", o.gap === "major" ? "bg-amber-500/14 text-amber-800 dark:text-amber-300" : "bg-muted text-muted-foreground")}>{GAP[o.gap]}</span>{o.deprecated && <span className="ml-2 text-[11.5px] text-red-700 dark:text-red-400">dépréciée</span>}</td>
                        <td className="px-4 py-2 text-right">
                          <button disabled={busy !== null} className="text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40"
                            onClick={() => void give(`Mettre à jour ${o.name} vers ${o.latest}`, `Mets à jour ${o.name} de ${o.current} vers ${o.latest}${o.gap === "major" ? " (version majeure : lis le guide de migration et adapte le code)" : ""}.${o.deprecated ? ` La version actuelle est dépréciée : ${o.deprecated}.` : ""} Régénère package-lock.json et vérifie typecheck, tests et build.`)}>
                            Confier à un agent
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </Panel>
        </div>
      )}
    </PageShell>
  );
}

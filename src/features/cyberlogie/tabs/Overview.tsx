import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CaretRightIcon, CheckIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, shortSha, useActivity, useApp, useEnvs, useReleases, useTasks, useTeamStats, type Spec } from "../api";
import { activityLink, activityStatus, KIND_LABEL } from "../live";
import { CountUp, Enter, Stagger, StaggerItem } from "../motion";
import type { TabProps } from "../CyberlogiePage";
import { AgentFace, Callout, Panel, Status } from "../ui";


export function Overview({ app, base }: TabProps) {
  const { data: tasks } = useTasks(app.id);
  const { data: envs } = useEnvs(app.id);
  const { data: appData } = useApp(app.id);
  const { data: stats } = useTeamStats(app.id);
  const { data: activity } = useActivity(app.id);
  const { data: releases } = useReleases(app.id);
  const { data: specs } = useQuery({ queryKey: ["cl", "specs", app.id], queryFn: () => cl<{ specs: Spec[] }>("GET", `/apps/${app.id}/specs`).then((r) => r.specs) });

  const list = tasks ?? [];
  const count = (...s: string[]) => list.filter((t) => s.includes(t.status)).length;
  const staging = envs?.find((e) => e.kind === "staging");
  const production = envs?.find((e) => e.kind === "production");
  const liveSha = (e: typeof staging) => e?.deployments.find((d) => d.id === e.current_deployment_id)?.sha ?? null;
  const awaiting = (envs ?? []).flatMap((e) => e.deployments.filter((d) => d.status === "awaiting_approval").map((d) => ({ d, e })));
  const readySpec = specs?.find((s) => s.status === "ready");
  const review = list.filter((t) => t.status === "review");
  const working = (stats ?? []).filter((m) => m.current);

  const steps = [
    { done: (appData?.team.length ?? 0) > 0, label: "Composer l'équipe d'agents", to: `${base}/team` },
    { done: list.length > 0 || !!specs?.length, label: "Décrire une première fonction dans le Studio", to: `${base}/studio` },
    { done: count("merged") > 0, label: "Valider une première tâche", to: `${base}/tasks` },
    { done: staging?.status === "running", label: "Voir l'application en staging", to: `${base}/deploy` },
    { done: (releases?.length ?? 0) > 0, label: "Créer une première release", to: `${base}/releases` },
    { done: production?.status === "running", label: "Mettre en production", to: `${base}/deploy` },
  ];
  const onboarding = steps.some((s) => !s.done) && app.status === "ready";

  const next =
    review.length ? { title: `${review.length} tâche${review.length > 1 ? "s" : ""} à valider`, body: review.slice(0, 3).map((t) => t.title).join(", "), to: review.length === 1 ? `${base}/tasks/${review[0]!.id}` : `${base}/tasks`, cta: "Relire" }
    : awaiting.length ? { title: `${awaiting[0]!.e.name} attend votre validation`, body: `Version ${shortSha(awaiting[0]!.d.sha)}${(awaiting[0]!.d.destructive ?? []).length ? ", avec une migration destructive" : ""}.`, to: `${base}/deploy`, cta: "Valider" }
    : readySpec ? { title: "Une spec est prête", body: readySpec.brief, to: `${base}/spec`, cta: "Relire la spec" }
    : null;

  return (
    <PageShell>
      <PageHeader
        title={app.name}
        description={app.description ?? undefined}
        actions={<Link to={`${base}/studio`}><Button size="sm">Ouvrir le Studio</Button></Link>}
      />
      {app.status !== "ready" && (
        <Callout tone={app.status === "error" ? "danger" : "info"} className="mb-4" title={<span className="inline-flex items-center gap-2"><Status value={app.status} />{app.status === "creating" ? "Préparation de l'application" : "Problème"}</span>}>
          {app.status_detail}
        </Callout>
      )}

      {next && (
        <Enter id={next.title}>
        <Link to={next.to} className="group mb-4 flex items-center gap-4 rounded-xl border border-amber-500/40 bg-amber-500/[0.04] px-4 py-3 transition-colors hover:border-amber-500/60">
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium">{next.title}</div>
            <div className="truncate text-[12.5px] text-muted-foreground">{next.body}</div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium">{next.cta}<CaretRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" /></span>
        </Link>
        </Enter>
      )}

      {/* Le parcours : de la demande à la production */}
      <section className="mb-4 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-border/70 bg-border/70 md:grid-cols-6">
        <Stage to={`${base}/tasks`} label="À lancer" value={count("draft")} />
        <Stage to={`${base}/tasks`} label="En cours" value={count("queued", "running", "checking")} live={count("running", "checking") > 0} />
        <Stage to={`${base}/tasks`} label="À valider" value={count("review")} warn={count("review") > 0} />
        <Stage to={`${base}/tasks`} label="Fusionnées" value={count("merged")} />
        <Stage to={`${base}/deploy`} label="Staging" value={staging?.status === "running" ? shortSha(liveSha(staging)) || "en ligne" : "–"} mono hint={staging ? <Status value={staging.status} /> : undefined} />
        <Stage to={`${base}/deploy`} label="Production" value={production?.status === "running" ? (releases?.find((r) => r.sha === liveSha(production)) ? `v${releases.find((r) => r.sha === liveSha(production))!.version}` : shortSha(liveSha(production))) : "–"} mono hint={production ? <Status value={production.status} /> : undefined} />
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-4">
          {onboarding && (
            <Panel title={<span>Premiers pas <span className="font-normal text-muted-foreground">{steps.filter((s) => s.done).length}/{steps.length}</span></span>} flush>
              <ol className="divide-y divide-border/60">
                {steps.map((s, i) => {
                  const current = !s.done && steps.slice(0, i).every((p) => p.done);
                  return (
                    <li key={s.label}>
                      <Link to={s.to} className={cn("flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/40", s.done && "text-muted-foreground")}>
                        <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10.5px]", s.done ? "border-transparent bg-[#0aac23]/15 text-[#0aac23]" : current ? "border-foreground/50" : "border-border")}>
                          {s.done ? <CheckIcon weight="bold" className="h-3 w-3" /> : i + 1}
                        </span>
                        <span className={cn("flex-1", current && "font-medium")}>{s.label}</span>
                        {current && <CaretRightIcon className="h-3.5 w-3.5 text-muted-foreground" />}
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </Panel>
          )}
          <Panel title="Activité" flush>
            {!activity?.length ? <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Rien encore.</p> : (
              <Stagger as="ul" className="divide-y divide-border/60">
                {activity.slice(0, 14).map((a, i) => (
                  <StaggerItem as="li" key={`${a.kind}-${a.ref_id}-${i}`}>
                    <Link to={activityLink(base, a)} className="flex items-center gap-3 px-4 py-2 text-[12.5px] hover:bg-accent/40">
                      <span className="w-[86px] shrink-0 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{KIND_LABEL[a.kind]}</span>
                      <span className="min-w-0 flex-1 truncate">{a.title}{a.detail && <span className="text-muted-foreground"> · {a.detail}</span>}</span>
                      {activityStatus(a)}
                      <span className="w-20 shrink-0 text-right text-muted-foreground">{ago(a.at)}</span>
                    </Link>
                  </StaggerItem>
                ))}
              </Stagger>
            )}
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="L'équipe" actions={<Link to={`${base}/team`} className="text-[12px] text-muted-foreground hover:text-foreground">Voir</Link>}>
            {!stats?.length ? <Link to={`${base}/team`} className="text-[13px] underline">Composer l'équipe</Link> : (
              <ul className="space-y-2.5">
                {stats.map((m) => (
                  <li key={`${m.agent_id}-${m.role}`} className="flex items-center gap-2.5 text-[12.5px]">
                    <AgentFace agent={m.agent} className="h-7 w-7" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{m.agent?.name}</div>
                      {m.current
                        ? <Link to={`${base}/tasks/${m.current.id}`} className="flex items-center gap-1.5 truncate text-muted-foreground hover:text-foreground"><span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" /><span className="truncate">{m.current.title}</span></Link>
                        : <div className="text-muted-foreground">disponible</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {working.length === 0 && count("queued") > 0 && <p className="mt-3 text-[12px] text-muted-foreground">{count("queued")} en file.</p>}
          </Panel>
          <Panel title="Environnements">
            <ul className="space-y-3">
              {(envs ?? []).map((e) => (
                <li key={e.id} className="text-[12.5px]">
                  <div className="flex items-center gap-2"><span className="flex-1 font-medium">{e.name}</span><Status value={e.status} /></div>
                  {e.url && e.status === "running"
                    ? <a href={e.url} target="_blank" rel="noreferrer" className="block truncate font-mono text-[11.5px] text-muted-foreground underline">{e.url.replace(/^https?:\/\//, "")}</a>
                    : <div className="text-[12px] text-muted-foreground">{e.kind === "preview" ? "Serveur de dev sur main" : "Pas encore en ligne"}</div>}
                </li>
              ))}
            </ul>
          </Panel>
          <p className="px-1 text-[11.5px] leading-relaxed text-muted-foreground">
            {app.template} {app.template_version} · {app.git_provider === "gitea" && app.git_web_url ? <a className="underline" href={app.git_web_url} target="_blank" rel="noreferrer">dépôt Gitea</a> : "dépôt local"} · {app.formula === "cloud" ? "Cyber Cloud" : "chez le client"}
          </p>
        </div>
      </div>
    </PageShell>
  );
}

function Stage({ to, label, value, hint, warn, live, mono }: { to: string; label: string; value: React.ReactNode; hint?: React.ReactNode; warn?: boolean; live?: boolean; mono?: boolean }) {
  return (
    <Link to={to} className="bg-card px-4 py-3 transition-colors hover:bg-accent/40">
      <div className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
        {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />}{label}
      </div>
      <div className={cn("mt-1 truncate text-[20px] font-semibold tracking-tight tabular-nums", mono && "font-mono text-[15px] leading-[30px]", warn && "text-amber-700 dark:text-amber-400")}>{typeof value === "number" ? <CountUp value={value} /> : value}</div>
      {hint && <div className="mt-0.5">{hint}</div>}
    </Link>
  );
}

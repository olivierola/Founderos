import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowClockwiseIcon, CheckIcon, MinusIcon, WarningIcon, WrenchIcon, XIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, fixTask, shortSha, useEnvs, useScans, type Finding, type Hardening, type Role, type Scan, type Watch } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Empty, EnvSelect, Mono, Panel, pickEnv, Status, useAction } from "../ui";

// Posture : la sécurité de l'application en une note, faite de trois parties
// (le code sur main, l'environnement exposé, les dépendances), et la liste de
// ce qu'il faut corriger. Chaque point part à un agent en un clic.

export const SEVERITY: Array<{ key: Finding["severity"]; label: string; dot: string }> = [
  { key: "critical", label: "Critique", dot: "bg-[#dc3c3d]" },
  { key: "high", label: "Élevée", dot: "bg-[#e5711a]" },
  { key: "medium", label: "Moyenne", dot: "bg-[#e0a800]" },
  { key: "low", label: "Faible", dot: "bg-muted-foreground/60" },
  { key: "info", label: "Info", dot: "bg-muted-foreground/30" },
];
const CHECK_LABEL: Record<Finding["check"], string> = { dependencies: "Dépendances", secrets: "Secrets", core: "Noyau", variables: "Variables", migrations: "Migrations" };
const SCAN_LABEL: Record<Scan["status"], string> = { running: "En cours", passed: "Saine", warning: "À surveiller", failed: "À corriger" };

function codeScore(scan: Scan | undefined): number | null {
  if (!scan || scan.status === "running") return null;
  const s = scan.summary;
  return Math.max(0, 100 - 25 * (s.critical ?? 0) - 12 * (s.high ?? 0) - 4 * (s.medium ?? 0) - (s.low ?? 0));
}
function depScore(w: Watch | undefined): number | null {
  if (!w || w.advisories_error) return null;
  let n = 100;
  for (const a of w.advisories) {
    const prod = a.packages.some((p) => !p.dev);
    n -= (a.severity === "critical" ? 20 : a.severity === "high" ? 10 : a.severity === "medium" ? 3 : 1) * (prod ? 1 : 0.3);
  }
  return Math.max(0, Math.round(n));
}
const grade = (n: number) => (n >= 90 ? "A" : n >= 80 ? "B" : n >= 65 ? "C" : n >= 50 ? "D" : "E");
const tone = (n: number | null) => (n === null ? "text-muted-foreground" : n >= 80 ? "text-[#0aac23]" : n >= 65 ? "text-[#e0a800]" : "text-[#dc3c3d]");
const stroke = (n: number) => (n >= 80 ? "#0aac23" : n >= 65 ? "#e0a800" : "#dc3c3d");

interface Fix { key: string; severity: Finding["severity"]; source: string; title: string; detail?: string; prompt: string; role: Role }

export function SecurityTab({ app, base }: TabProps) {
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const { data: scans } = useScans(app.id);
  const { data: envs } = useEnvs(app.id);
  const [chosenEnv, setChosenEnv] = useState<string | null>(null);
  const env = pickEnv(envs, chosenEnv, ["production", "staging", "preview"]);
  const [chosen, setChosen] = useState<string | null>(null);
  const scan = scans?.find((s) => s.id === chosen) ?? scans?.[0];
  const running = scans?.some((s) => s.status === "running");
  const hardening = useQuery({
    queryKey: ["cl", "hardening", env?.id],
    enabled: !!env && env.status === "running",
    queryFn: () => cl<Hardening>("GET", `/environments/${env!.id}/hardening`),
    retry: false,
  });
  const watch = useQuery({ queryKey: ["cl", "watch", app.id], enabled: app.status === "ready", queryFn: () => cl<Watch>("GET", `/apps/${app.id}/watch`), staleTime: 10 * 60_000, retry: false });

  const parts = [
    { label: "Code sur main", score: codeScore(scan), weight: 0.45, to: "#code", hint: scan ? `analyse de ${shortSha(scan.sha)}, ${ago(scan.created_at)}` : "pas encore analysé" },
    { label: `Environnement ${env?.name ?? ""}`.trim(), score: hardening.data?.score ?? null, weight: 0.3, to: "#env", hint: hardening.data ? `${hardening.data.checks.filter((c) => c.status === "pass").length} contrôles réussis sur ${hardening.data.checks.filter((c) => c.status !== "na").length}` : env?.status === "running" ? "contrôle en cours" : "ne tourne pas" },
    { label: "Dépendances", score: depScore(watch.data), weight: 0.25, to: `${base}/watch`, hint: watch.data ? `${watch.data.advisories.length} avis sur ${watch.data.packages.total} paquets` : watch.isError ? "veille indisponible" : "lecture des avis…" },
  ];
  const known = parts.filter((p) => p.score !== null);
  const overall = known.length ? Math.round(known.reduce((n, p) => n + p.score! * p.weight, 0) / known.reduce((n, p) => n + p.weight, 0)) : null;

  const fixes: Fix[] = [
    ...(scan?.findings ?? []).filter((f) => ["critical", "high", "medium"].includes(f.severity)).map((f, i): Fix => ({
      key: `f${i}`, severity: f.severity, source: CHECK_LABEL[f.check], title: f.title, detail: f.file ?? f.detail,
      role: f.check === "variables" ? "devops" : "fullstack",
      prompt: f.check === "secrets"
        ? `L'analyse de sécurité a trouvé un secret écrit dans le code : ${f.title}${f.file ? ` (${f.file})` : ""}. Retire-le du code, lis la valeur depuis une variable d'environnement, documente la clé dans .env.example (sans valeur). Ne recopie jamais la valeur dans un message.`
        : `L'analyse de sécurité de main signale : ${f.title}${f.file ? ` (${f.file})` : ""}.\n${f.detail ?? ""}\nCorrige la cause sans toucher au noyau verrouillé, et vérifie typecheck, tests et build.`,
    })),
    ...(hardening.data?.checks ?? []).filter((c) => c.status === "fail").map((c): Fix => ({
      key: `h${c.id}`, severity: c.weight >= 3 ? "high" : "medium", source: "Environnement", title: `${c.label} absent en ${hardening.data!.env}`, detail: c.advice, role: "devops",
      prompt: `Le contrôle de durcissement de l'environnement ${hardening.data!.env} échoue : ${c.label}.\nConseil : ${c.advice}\nAjoute-le proprement (next.config.ts, fonction headers(), ou middleware), sans casser l'aperçu en développement (le Studio l'affiche dans une iframe), puis vérifie le build.`,
    })),
    ...(watch.data?.advisories ?? []).filter((a) => (a.severity === "critical" || a.severity === "high") && a.packages.some((p) => !p.dev)).map((a): Fix => ({
      key: `a${a.id}`, severity: a.severity === "critical" ? "critical" : "high", source: "Dépendance", title: `${a.packages.map((p) => `${p.name} ${p.version}`).join(", ")} : ${a.summary}`, detail: a.id, role: "devops",
      prompt: `Un avis de sécurité (${a.id}${a.aliases.length ? `, ${a.aliases.join(", ")}` : ""}) touche ${a.packages.map((p) => `${p.name}@${p.version}${p.fixed ? ` (corrigé en ${p.fixed})` : ""}`).join(", ")} : ${a.summary}.\nMets à jour vers une version corrigée (dépendance directe, ou override npm pour une dépendance transitive), régénère package-lock.json, puis vérifie typecheck, tests et build.`,
    })),
  ].sort((a, b) => SEVERITY.findIndex((s) => s.key === a.severity) - SEVERITY.findIndex((s) => s.key === b.severity));

  async function fix(f: Fix) {
    const r = await act(f.key, () => fixTask(app.id, `Sécurité : ${f.title}`, f.prompt, f.role), "Confié à un agent");
    if (r) navigate(`${base}/tasks/${r.task.id}`);
  }

  return (
    <PageShell>
      <PageHeader
        title="Posture de sécurité"
        description="Une note faite du code de main, de l'environnement exposé et des dépendances. Chaque point à corriger part à un agent."
        actions={<Button size="sm" disabled={!!running || busy === "scan" || app.status !== "ready"} onClick={() => act("scan", () => cl("POST", `/apps/${app.id}/scans`, {}))}>{running ? "Analyse en cours" : "Analyser main"}</Button>}
      />

      {/* La note */}
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="flex items-center gap-5 rounded-xl border border-border/70 bg-card p-5">
          <Ring value={overall} />
          <div>
            <div className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Note globale</div>
            <div className={cn("mt-1 text-[15px] font-medium", tone(overall))}>{overall === null ? "En attente" : overall >= 80 ? "Bonne posture" : overall >= 65 ? "À renforcer" : "À corriger vite"}</div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">{fixes.length ? `${fixes.length} point${fixes.length > 1 ? "s" : ""} à corriger` : "Rien d'urgent"}</div>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {parts.map((p) => {
            const inner = (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{p.label}</span>
                  <span className={cn("text-[20px] font-semibold tabular-nums", tone(p.score))}>{p.score === null ? "–" : p.score}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${p.score ?? 0}%`, background: p.score === null ? "transparent" : stroke(p.score) }} /></div>
                <div className="mt-2 truncate text-[12px] text-muted-foreground">{p.hint}</div>
              </>
            );
            return p.to.startsWith("#")
              ? <a key={p.label} href={p.to} className="rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-foreground/20">{inner}</a>
              : <Link key={p.label} to={p.to} className="rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-foreground/20">{inner}</Link>;
          })}
        </div>
      </div>

      {/* À corriger */}
      {fixes.length > 0 && (
        <Panel className="mt-5" flush title={<span>À corriger <span className="font-normal text-muted-foreground">{fixes.length}</span></span>}>
          <ul className="divide-y divide-border/60">
            {fixes.slice(0, 12).map((f) => (
              <li key={f.key} className="flex items-center gap-3 px-4 py-2.5">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", SEVERITY.find((s) => s.key === f.severity)?.dot)} />
                <span className="w-[100px] shrink-0 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{f.source}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{f.title}</div>
                  {f.detail && <div className="truncate text-[12px] text-muted-foreground">{f.detail}</div>}
                </div>
                <Button size="sm" variant="outline" disabled={busy === f.key} onClick={() => void fix(f)}><WrenchIcon className="h-3.5 w-3.5" />Corriger</Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* L'environnement exposé */}
      <Panel className="mt-5 scroll-mt-4" title={<span id="env">Durcissement de l'environnement</span>} flush
        actions={<><EnvSelect envs={envs} value={env?.id} onChange={setChosenEnv} />{env?.status === "running" && <Button size="sm" variant="ghost" onClick={() => void hardening.refetch()} aria-label="Recontrôler"><ArrowClockwiseIcon className="h-4 w-4" /></Button>}</>}>
        {!env ? null : env.status !== "running" ? <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">{env.name} ne tourne pas : démarrez-le ou déployez-le pour le contrôler.</p>
          : hardening.isError ? <p className="px-4 py-6 text-center text-[12.5px] text-red-700 dark:text-red-400">{(hardening.error as Error).message}</p>
            : !hardening.data ? <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Contrôle en cours…</p> : (
              <ul className="divide-y divide-border/60">
                {hardening.data.checks.map((c) => (
                  <li key={c.id} className="flex items-start gap-3 px-4 py-2.5">
                    <CheckMark status={c.status} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium">{c.label}</div>
                      {c.value && <Mono className="block truncate text-muted-foreground">{c.value}</Mono>}
                      {c.status !== "pass" && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{c.advice}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
      </Panel>

      {/* Le code sur main */}
      <div id="code" className="mt-5 scroll-mt-4">
        {!scans ? null : !scan ? (
          <Empty>Aucune analyse du code pour l'instant. Lancez la première : elle porte sur main tel qu'il est.</Empty>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
            <div className="min-w-0 space-y-4">
              {scan.status === "running" ? <Empty>Analyse en cours : l'audit des dépendances peut prendre une minute.</Empty>
                : !scan.findings.length ? <Empty>Rien à signaler dans le code de cette version.</Empty>
                  : SEVERITY.map((sev) => {
                    const list = scan.findings.filter((f) => f.severity === sev.key);
                    if (!list.length) return null;
                    return (
                      <Panel key={sev.key} flush title={<span className="inline-flex items-center gap-2"><span className={cn("h-2 w-2 rounded-full", sev.dot)} />{sev.label}<span className="font-normal text-muted-foreground">{list.length}</span></span>}>
                        <ul className="divide-y divide-border/60">
                          {list.map((f, i) => (
                            <li key={i} className="flex items-baseline gap-3 px-4 py-3">
                              <span className="w-[92px] shrink-0 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{CHECK_LABEL[f.check]}</span>
                              <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-medium">{f.title}</div>
                                {f.file && <Mono className="text-muted-foreground">{f.file}</Mono>}
                                {f.detail && <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{f.detail}</p>}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </Panel>
                    );
                  })}
            </div>
            <Panel title="Analyses" flush>
              <ul className="py-1">
                {scans.map((s) => (
                  <li key={s.id}>
                    <button onClick={() => setChosen(s.id)} className={cn("flex w-full items-center gap-2 px-4 py-2 text-left text-[12.5px]", s.id === scan.id ? "bg-accent" : "hover:bg-accent/50")}>
                      <Mono className="flex-1">{shortSha(s.sha) || "main"}</Mono>
                      <span className="text-muted-foreground">{ago(s.created_at)}</span>
                      <Status value={s.status === "running" ? "running" : s.status} label={SCAN_LABEL[s.status]} />
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        )}
      </div>
    </PageShell>
  );
}

function CheckMark({ status }: { status: Hardening["checks"][number]["status"] }) {
  if (status === "pass") return <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#0aac23]/12 text-[#0aac23]"><CheckIcon weight="bold" className="h-3 w-3" /></span>;
  if (status === "fail") return <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#dc3c3d]/12 text-[#dc3c3d]"><XIcon weight="bold" className="h-3 w-3" /></span>;
  if (status === "warn") return <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-amber-500/14 text-amber-600"><WarningIcon weight="bold" className="h-3 w-3" /></span>;
  return <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" title="Sans objet ici"><MinusIcon weight="bold" className="h-3 w-3" /></span>;
}

/** La note en anneau : la lettre au centre, la part remplie selon le score. */
function Ring({ value }: { value: number | null }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <div className="relative h-[84px] w-[84px] shrink-0" role="img" aria-label={value === null ? "Note en attente" : `Note ${grade(value)}, ${value} sur 100`}>
      <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
        <circle cx="42" cy="42" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="7" />
        {value !== null && <circle cx="42" cy="42" r={r} fill="none" stroke={stroke(value)} strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} className="transition-[stroke-dashoffset] duration-1000" />}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-[26px] font-semibold leading-none tracking-tight">{value === null ? "–" : grade(value)}</div>
          {value !== null && <div className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">{value}/100</div>}
        </div>
      </div>
    </div>
  );
}

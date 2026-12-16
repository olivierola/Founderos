import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowsClockwiseIcon, LinkSimpleIcon, PlusIcon, WarningIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cl, ROLE_LABEL, TASK_LABEL, ago, shortSha, useApp, useAutopilot, useMissions, useTask, useTasks, type AgentRef, type Mission, type AiReview, type ClTask, type Role, type TeamMember } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { AgentFace, area, Callout, Empty, field, LogBox, Mono, Panel, Segmented, Status, Toggle, useAction, useConfirm } from "../ui";
import { CiSteps } from "./Pipelines";
import { MissionCard } from "../studio/MissionCard";

const COLUMNS: Array<{ label: string; statuses: ClTask["status"][] }> = [
  { label: "À lancer", statuses: ["draft"] },
  { label: "En cours", statuses: ["queued", "running", "checking"] },
  { label: "À valider", statuses: ["review", "failed"] },
  { label: "Terminées", statuses: ["merged", "rejected", "cancelled"] },
];
const KIND_LABEL: Record<ClTask["kind"], string> = { feature: "Fonction", fix: "Correctif", upgrade: "Mise à jour" };
const OPEN: ClTask["status"][] = ["draft", "queued", "running", "checking", "review", "failed"];

/** L'agent qui porte la tâche : celui choisi, sinon celui du rôle dans l'équipe. */
export function agentOf(task: Pick<ClTask, "agent_id" | "role">, team: TeamMember[] | undefined): AgentRef | null {
  const list = team ?? [];
  return (task.agent_id ? list.find((m) => m.agent_id === task.agent_id) : list.find((m) => m.role === task.role) ?? list.find((m) => m.role === "fullstack"))?.agent ?? null;
}

export function TasksTab({ app, base, sub }: TabProps) {
  const { data: tasks } = useTasks(app.id);
  const { data: appData } = useApp(app.id);
  const [creating, setCreating] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const { data: missions } = useMissions(app.id);
  if (sub) return <TaskDetail taskId={sub} base={base} appId={app.id} />;
  const byId = new Map((tasks ?? []).map((t) => [t.id, t]));
  const missionOf = new Map((missions ?? []).map((m) => [m.id, m]));
  const open = (missions ?? []).filter((m) => m.status === "running" || m.status === "blocked" || m.status === "review");
  return (
    <PageShell>
      <PageHeader
        title="Tâches"
        description="Chaque tâche : un agent, une branche, une CI, une relecture, puis votre validation avant la fusion."
        actions={!creating && <Button onClick={() => setCreating(true)} disabled={app.status !== "ready"}><PlusIcon className="h-4 w-4" />Nouvelle tâche</Button>}
      />
      {creating && <NewTask appId={app.id} tasks={tasks ?? []} onDone={() => setCreating(false)} />}
      {open.length > 0 && (
        <div className="mb-5">
          <div className="px-1 pb-2 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Missions en cours · {open.length}</div>
          <div className="grid gap-3 lg:grid-cols-2">
            {open.map((m) => <MissionCard key={m.id} mission={m} team={appData?.team ?? []} base={base} />)}
          </div>
        </div>
      )}
      {!tasks?.length ? (
        <Empty action={<Link to={`${base}/studio`} className="text-[13px] underline">Ouvrir le Studio</Link>}>
          Aucune tâche. Créez-en une, demandez une spec, ou dites simplement dans le Studio ce que vous voulez construire.
        </Empty>
      ) : (
        <div className="grid gap-3 lg:grid-cols-4">
          {COLUMNS.map((c, ci) => {
            const all = tasks.filter((t) => c.statuses.includes(t.status));
            const list = ci === 3 && !doneOpen ? all.slice(0, 8) : all;
            return (
              <div key={c.label} className="rounded-xl bg-muted/40 p-2">
                <div className="px-2 pb-2 pt-1 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{c.label} · {all.length}</div>
                <div className="space-y-2">
                  {list.map((t) => <TaskCard key={t.id} task={t} base={base} team={appData?.team} byId={byId} mission={t.mission_id ? missionOf.get(t.mission_id) : undefined} />)}
                  {ci === 3 && all.length > 8 && (
                    <button onClick={() => setDoneOpen((o) => !o)} className="w-full py-1 text-[12px] text-muted-foreground hover:text-foreground">{doneOpen ? "Réduire" : `Voir les ${all.length - 8} autres`}</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PageShell>
  );
}

function TaskCard({ task: t, base, team, byId, mission }: { task: ClTask; base: string; team: TeamMember[] | undefined; byId: Map<string, ClTask>; mission?: Mission }) {
  const agent = agentOf(t, team);
  const waiting = t.status === "queued" && t.depends_on.some((d) => byId.get(d)?.status !== "merged");
  return (
    <Link to={`${base}/tasks/${t.id}`} className="block rounded-lg border border-border/70 bg-card p-3 transition-colors hover:border-foreground/20">
      {mission && <div className="mb-1 truncate text-[11px] text-muted-foreground">{mission.title}</div>}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 text-[13px] font-medium leading-snug">{t.title}</div>
        {t.kind !== "feature" && <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{KIND_LABEL[t.kind]}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
        <AgentFace agent={agent} className="h-5 w-5" />
        <Status value={t.status} label={waiting ? "attend" : TASK_LABEL[t.status]} />
        {t.attempts > 1 && <span title="Reprises automatiques ou demandées"><ArrowsClockwiseIcon className="mr-0.5 inline h-3 w-3" />{t.attempts}</span>}
        {t.ai_review && t.status === "review" && <Status value={t.ai_review.verdict} label={t.ai_review.verdict === "approve" ? "relu, favorable" : "relu, réserves"} />}
        {t.destructive_migrations.length > 0 && <span className="text-red-700 dark:text-red-400" title="Migration destructive"><WarningIcon className="inline h-3.5 w-3.5" /></span>}
        {t.files_changed > 0 && <span className="ml-auto tabular-nums">+{t.insertions} −{t.deletions}</span>}
      </div>
      {waiting && <div className="mt-1.5 text-[11.5px] text-muted-foreground">Après : {t.depends_on.map((d) => byId.get(d)?.title ?? "une tâche").join(", ")}</div>}
    </Link>
  );
}

function NewTask({ appId, tasks, onDone }: { appId: string; tasks: ClTask[]; onDone: () => void }) {
  const { act, busy } = useAction();
  const { data } = useApp(appId);
  const { data: pilot } = useAutopilot(appId);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<"feature" | "fix">("feature");
  const [role, setRole] = useState<Role>("fullstack");
  const [agentId, setAgentId] = useState("");
  const [after, setAfter] = useState<string[]>([]);
  const [start, setStart] = useState<boolean | null>(null);
  const startNow = start ?? pilot?.auto_start ?? true;
  const open = tasks.filter((t) => OPEN.includes(t.status));
  return (
    <Panel className="mb-5">
      <div className="grid gap-3">
        <div className="flex gap-2">
          <Segmented value={kind} onChange={setKind} options={[{ value: "feature", label: "Fonction" }, { value: "fix", label: "Correctif" }]} />
          <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "fix" ? "Titre : Le total du devis ignore la TVA" : "Titre : Ajouter la gestion des clients"} autoFocus />
        </div>
        <textarea className={area} rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={kind === "fix" ? "Ce qui se passe, ce qui devrait se passer, comment le reproduire." : "Les consignes : ce qu'il faut faire, où, et comment savoir que c'est fini."} />
        <div className="flex flex-wrap items-center gap-2">
          <select className={`${field} w-40`} value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Rôle">
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <select className={`${field} w-56`} value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="Agent">
            <option value="">Agent du rôle (automatique)</option>
            {(data?.team ?? []).map((m) => <option key={m.agent_id} value={m.agent_id}>{m.agent?.name} · {ROLE_LABEL[m.role]}</option>)}
          </select>
          {open.length > 0 && (
            <select className={`${field} w-56`} value="" onChange={(e) => { const v = e.target.value; if (v) setAfter((a) => a.includes(v) ? a : [...a, v]); }} aria-label="Après">
              <option value="">Après une autre tâche…</option>
              {open.filter((t) => !after.includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          )}
        </div>
        {after.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {after.map((id) => (
              <button key={id} onClick={() => setAfter((a) => a.filter((x) => x !== id))} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground" title="Retirer">
                <LinkSimpleIcon className="h-3 w-3" />après {tasks.find((t) => t.id === id)?.title}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-3 border-t border-border/60 pt-3">
          <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <Toggle checked={startNow} onChange={setStart} label="Lancer tout de suite" />
            Lancer tout de suite
          </label>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={onDone}>Annuler</Button>
            <Button disabled={!title.trim() || !prompt.trim() || busy === "new"} onClick={async () => {
              if (await act("new", () => cl("POST", `/apps/${appId}/tasks`, { title, prompt, role, kind, agent_id: agentId || null, depends_on: after, start: startNow }), startNow ? "Tâche lancée" : "Tâche créée")) onDone();
            }}>{startNow ? "Lancer" : "Créer"}</Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function TaskDetail({ taskId, base, appId }: { taskId: string; base: string; appId: string }) {
  const { data } = useTask(taskId);
  const { data: appData } = useApp(appId);
  const { data: tasks } = useTasks(appId);
  const { act, busy } = useAction();
  const [confirmNode, ask] = useConfirm();
  const [note, setNote] = useState("");
  const [showDiff, setShowDiff] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const diff = useQuery({
    queryKey: ["cl", "diff", taskId, data?.task.head_sha],
    enabled: showDiff && !!data?.task.head_sha,
    queryFn: () => cl<{ diff: string }>("GET", `/tasks/${taskId}/diff`).then((r) => r.diff),
  });
  if (!data) return null;
  const { task, events, ci } = data;
  const agent = agentOf(task, appData?.team);
  const canStart = ["draft", "failed", "cancelled"].includes(task.status);
  const canCancel = ["queued", "running", "checking"].includes(task.status);
  const inReview = task.status === "review";
  const locked = task.locked_violations.length > 0;
  const destructive = task.destructive_migrations.length > 0;
  const deps = task.depends_on.map((d) => tasks?.find((t) => t.id === d)).filter((t): t is ClTask => !!t);

  async function approve() {
    if (locked || destructive) {
      const ok = await ask({
        title: "Fusionner malgré tout ?",
        body: <>
          {locked && <p>La branche modifie le noyau verrouillé du template (<span className="font-mono">{task.locked_violations.join(", ")}</span>) : la prochaine mise à jour du template remplacera ces fichiers.</p>}
          {destructive && <p className={cn(locked && "mt-2")}>Elle ajoute une migration destructive (<span className="font-mono">{task.destructive_migrations.join(", ")}</span>). En production, le déploiement demandera votre validation et fera une sauvegarde avant de l'appliquer.</p>}
        </>,
        confirm: "Fusionner", danger: true,
      });
      if (!ok) return;
    }
    await act("approve", () => cl("POST", `/tasks/${task.id}/approve`, { force: locked }), "Fusionnée dans main");
  }

  async function reject() {
    if (await ask({ title: "Rejeter la tâche ?", body: "La branche est abandonnée. Les tâches qui en dépendent repassent en brouillon.", confirm: "Rejeter", danger: true })) {
      await act("reject", () => cl("POST", `/tasks/${task.id}/reject`, { note }), "Rejetée");
    }
  }

  return (
    <PageShell>
      {confirmNode}
      <PageHeader
        title={task.title}
        leading={<Link to={`${base}/tasks`} className="text-[13px] text-muted-foreground hover:text-foreground">Tâches /</Link>}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Status value={task.status} label={TASK_LABEL[task.status]} />
            <span className="inline-flex items-center gap-1.5"><AgentFace agent={agent} className="h-5 w-5" />{agent?.name ?? "Agent"} · {ROLE_LABEL[task.role]}</span>
            {task.kind !== "feature" && <span>{KIND_LABEL[task.kind]}{task.template_version ? ` ${task.template_version}` : ""}</span>}
            {task.branch && <Mono>{task.branch}</Mono>}
            {task.head_sha && <Mono>{shortSha(task.head_sha)}</Mono>}
            {task.attempts > 1 && <span>essai {task.attempts}</span>}
          </span>
        }
        actions={<>
          {canStart && <Button onClick={() => act("start", () => cl("POST", `/tasks/${task.id}/start`, {}))} disabled={busy === "start"}>{task.status === "draft" ? "Lancer" : "Relancer"}</Button>}
          {canCancel && <Button variant="outline" onClick={() => act("cancel", () => cl("POST", `/tasks/${task.id}/cancel`, {}))}>Arrêter</Button>}
          {inReview && (
            <Button variant="outline" disabled={busy === "preview"} onClick={async () => {
              const r = await act("preview", () => cl<{ url: string }>("POST", `/tasks/${task.id}/preview`, {}));
              if (r) setPreview(r.url);
            }}>Aperçu de la branche</Button>
          )}
          {inReview && (
            <Button variant="outline" disabled={busy === "review"} onClick={() => act("review", () => cl("POST", `/tasks/${task.id}/review`, {}), "Relecture terminée")}>
              {busy === "review" ? "Relecture…" : task.ai_review ? "Relire à nouveau" : "Faire relire"}
            </Button>
          )}
          {inReview && <Button disabled={busy === "approve"} onClick={() => void approve()}>{busy === "approve" ? "Fusion…" : "Valider et fusionner"}</Button>}
        </>}
      />
      <div className="mb-4 space-y-3 empty:hidden">
        {preview && (
          <Callout>Aperçu : <a className="font-mono underline" href={preview} target="_blank" rel="noreferrer">{preview}</a> (le premier chargement compile la page)</Callout>
        )}
        {destructive && (
          <Callout tone="danger" title="Migration destructive">
            <span className="font-mono">{task.destructive_migrations.join(", ")}</span> supprime ou réécrit des données. La production exigera une validation et une sauvegarde.
          </Callout>
        )}
        {locked && (
          <Callout tone="warn" title="Noyau verrouillé modifié">
            <span className="font-mono">{task.locked_violations.join(", ")}</span>. Ces fichiers appartiennent au template : la fusion demandera une confirmation.
          </Callout>
        )}
        {task.error && <Callout tone="danger">{task.error}</Callout>}
        {task.status === "queued" && deps.some((d) => d.status !== "merged") && (
          <Callout title="En attente">La tâche démarre quand {deps.filter((d) => d.status !== "merged").map((d) => `« ${d.title} »`).join(" et ")} sera fusionnée.</Callout>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-4">
          {task.ai_review && <ReviewPanel review={task.ai_review} />}
          {task.summary && <Panel title="Résumé de l'agent"><p className="whitespace-pre-wrap text-[13px] leading-relaxed">{task.summary}</p></Panel>}
          <Panel title="Fil de l'agent">
            <div className="max-h-[480px] space-y-1.5 overflow-y-auto scrollbar-hide">
              {events.map((e) => (
                <div key={e.id} className={cn("flex gap-3 text-[12.5px]", e.kind === "error" && "text-red-600 dark:text-red-400")}>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                  <span className={cn("min-w-0 whitespace-pre-wrap break-words", e.kind === "tool" && "font-mono text-[11.5px] text-muted-foreground", (e.kind === "status" || e.kind === "review") && "font-medium")}>{e.text}</span>
                </div>
              ))}
              {!events.length && <p className="text-[13px] text-muted-foreground">Rien pour l'instant.</p>}
            </div>
          </Panel>
          {task.head_sha && (
            <Panel title={`Changements · ${task.files_changed} fichier${task.files_changed > 1 ? "s" : ""}, +${task.insertions} −${task.deletions}`} actions={<Button size="sm" variant="ghost" onClick={() => setShowDiff((s) => !s)}>{showDiff ? "Masquer" : "Voir le diff"}</Button>}>
              {showDiff ? <DiffView text={diff.data ?? ""} /> : <p className="text-[12.5px] text-muted-foreground">Le diff de la branche par rapport à main.</p>}
            </Panel>
          )}
        </div>
        <div className="space-y-4">
          {(inReview || task.status === "failed") && (
            <Panel title="Votre décision">
              <textarea className={area} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Remarques pour l'agent" />
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="outline" disabled={busy === "revise" || !note.trim()} onClick={async () => { if (await act("revise", () => cl("POST", `/tasks/${task.id}/revise`, { note }), "Renvoyée à l'agent")) setNote(""); }}>Renvoyer à l'agent</Button>
                <Button size="sm" variant="ghost" onClick={() => void reject()}>Rejeter</Button>
              </div>
            </Panel>
          )}
          {ci && <Panel title={<span className="inline-flex items-center gap-2">CI de la branche <Status value={ci.status} /></span>}><CiSteps steps={ci.steps ?? []} /></Panel>}
          <Panel title="Consignes"><p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">{task.prompt}</p></Panel>
          {deps.length > 0 && (
            <Panel title="Après">
              {deps.map((d) => (
                <Link key={d.id} to={`${base}/tasks/${d.id}`} className="flex items-center gap-2 py-1 text-[12.5px] hover:text-foreground">
                  <span className="min-w-0 flex-1 truncate">{d.title}</span><Status value={d.status} label={TASK_LABEL[d.status]} />
                </Link>
              ))}
            </Panel>
          )}
          {data.preview.running && <Panel title="Journal de l'aperçu"><LogBox text={data.preview.logs.join("\n")} className="max-h-[220px]" /></Panel>}
          <p className="text-[11.5px] text-muted-foreground">
            Créée {ago(task.created_at)}{task.model ? ` · ${task.model}` : ""}{task.cost_usd > 0 ? ` · ${task.cost_usd.toFixed(3)} $` : ""}{task.run_id ? " · run visible dans Cyberpo" : ""}
          </p>
        </div>
      </div>
    </PageShell>
  );
}

const SEV: Record<AiReview["comments"][number]["severity"], { label: string; cls: string }> = {
  blocker: { label: "Bloquant", cls: "text-red-700 dark:text-red-400" },
  major: { label: "Important", cls: "text-amber-700 dark:text-amber-400" },
  minor: { label: "Mineur", cls: "text-muted-foreground" },
};

function ReviewPanel({ review }: { review: AiReview }) {
  return (
    <Panel title={<span className="inline-flex items-center gap-2">Relecture de {review.agent_name}<Status value={review.verdict} label={review.verdict === "approve" ? "favorable" : "changements demandés"} /></span>} actions={<span className="text-[12px] text-muted-foreground">{ago(review.at)}</span>}>
      <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{review.summary}</p>
      {review.comments.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-border/60 pt-3">
          {review.comments.map((c, i) => (
            <li key={i} className="flex gap-3 text-[12.5px]">
              <span className={cn("w-[72px] shrink-0 font-mono text-[10.5px] uppercase tracking-wider", SEV[c.severity].cls)}>{SEV[c.severity].label}</span>
              <div className="min-w-0 flex-1">
                {c.file && <Mono className="text-muted-foreground">{c.file}{c.line ? `:${c.line}` : ""}</Mono>}
                <p className="leading-relaxed">{c.comment}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function DiffView({ text }: { text: string }) {
  if (!text) return <p className="text-[12.5px] text-muted-foreground">Chargement…</p>;
  return (
    <pre className="max-h-[600px] overflow-auto rounded-lg bg-muted/40 p-3 font-mono text-[11.5px] leading-relaxed scrollbar-hide">
      {text.split("\n").map((l, i) => (
        <div key={i} className={cn(
          l.startsWith("+") && !l.startsWith("+++") && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
          l.startsWith("-") && !l.startsWith("---") && "bg-red-500/10 text-red-800 dark:text-red-300",
          l.startsWith("diff --git") && "mt-3 font-semibold text-foreground",
          l.startsWith("@@") && "text-sky-700 dark:text-sky-400",
        )}>{l || " "}</div>
      ))}
    </pre>
  );
}

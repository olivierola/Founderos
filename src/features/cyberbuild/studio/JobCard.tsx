import { useState } from "react";
import { ArrowsClockwiseIcon, CheckIcon, CircleNotchIcon, FlagIcon, PauseIcon, XIcon } from "@phosphor-icons/react";
import { AgentFace, useConfirm } from "@/features/cyberlogie/ui";
import { cn } from "@/lib/utils";
import { cb, JOB_LABEL, MISSION_LABEL, ROLE_LABEL, useCbAction, useJob, type Artifact, type Job, type Mission, type TeamMember } from "../api";
import { ArtifactView } from "../render/ArtifactView";

// Un travail d'agent dans la discussion : ce qu'il produit (vignette vivante),
// où il en est (création, critique, validation), et les gestes de la personne.

const STEPS = ["Création", "Critique", "Validation"] as const;

function stepOf(j: Job): { at: number; failed: boolean } {
  switch (j.status) {
    case "draft": case "queued": case "running": return { at: 0, failed: false };
    case "review": return { at: j.critique ? 2 : 1, failed: false };
    case "approved": return { at: 3, failed: false };
    case "failed": return { at: 0, failed: true };
    default: return { at: 0, failed: true };
  }
}

export const agentOfJob = (j: Pick<Job, "agent_id" | "role">, team: TeamMember[]) =>
  (j.agent_id ? team.find((m) => m.agent_id === j.agent_id) : team.find((m) => m.role === j.role) ?? team.find((m) => m.role === "designer"))?.agent ?? null;

export function Score({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-1.5 py-px font-mono text-[11px] tabular-nums",
      value >= 8 ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : value >= 6 ? "bg-amber-500/14 text-amber-700 dark:text-amber-400" : "bg-red-500/12 text-red-700 dark:text-red-400", className)}>
      {value}/10
    </span>
  );
}

export function JobCard({ job, team, artifacts, assets, onOpen, selected }: {
  job: Job; team: TeamMember[]; artifacts: Artifact[]; assets: Record<string, string>; onOpen: (artifactId: string) => void; selected?: boolean;
}) {
  const agent = agentOfJob(job, team);
  const active = job.status === "queued" || job.status === "running";
  const { at, failed } = stepOf(job);
  const { act, busy } = useCbAction();
  const [dialog, ask] = useConfirm();
  const [note, setNote] = useState<string | null>(null);
  const live = useJob(active ? job.id : undefined, true);
  const lastEvent = [...(live.data?.events ?? [])].reverse().find((e) => e.kind !== "status")?.text;
  const outIds = [...new Set([...(job.outputs ?? []).map((o) => o.artifact_id), ...(job.artifact_id ? [job.artifact_id] : [])])];
  const outs = outIds.map((id) => artifacts.find((a) => a.id === id)).filter((a): a is Artifact => !!a);

  async function reject() {
    if (!(await ask({ title: "Rejeter ce travail ?", body: "Les œuvres qu'il a créées sont archivées. Les travaux qui en dépendent attendent.", confirm: "Rejeter", danger: true }))) return;
    await act("reject", () => cb("POST", `/jobs/${job.id}/reject`, {}), "Travail rejeté");
  }

  return (
    <div className={cn("overflow-hidden rounded-xl border bg-background transition-colors", selected ? "border-foreground/30" : "border-border")}>
      {dialog}
      {outs.length > 0 && (
        <div className={cn("grid gap-px bg-border", outs.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {outs.slice(0, 4).map((a) => (
            <button key={a.id} onClick={() => onOpen(a.id)} className="group relative block aspect-[16/10] bg-muted" title={`Ouvrir « ${a.name} »`}>
              <ArtifactView artifact={a} content={a.content} assets={assets} thumb className="pointer-events-none" />
              <span className="absolute bottom-1.5 left-1.5 max-w-[80%] truncate rounded-full bg-background/90 px-2 py-0.5 text-[11px] opacity-0 transition-opacity group-hover:opacity-100">{a.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="px-3.5 py-3">
        <div className="flex items-start gap-2.5">
          <AgentFace agent={agent} className="mt-0.5 h-6 w-6" />
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-medium leading-snug">{job.title}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
              <span>{agent?.name ?? ROLE_LABEL[job.role] ?? job.role}</span>
              <span>· {JOB_LABEL[job.status]}</span>
              {job.attempts > 1 && <span title="Reprises"><ArrowsClockwiseIcon className="mr-0.5 inline h-3 w-3" />{job.attempts}</span>}
              {job.critique && <Score value={job.critique.score} />}
            </div>
          </div>
          {active && (
            <button onClick={() => void act("cancel", () => cb("POST", `/jobs/${job.id}/cancel`, {}), "Travail annulé")} disabled={!!busy} aria-label="Annuler" title="Annuler"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><PauseIcon className="h-3.5 w-3.5" /></button>
          )}
        </div>

        {/* Où il en est */}
        <ol className="mt-3 flex items-center gap-1.5">
          {STEPS.map((s, i) => {
            const done = i < at, current = i === at && !failed && job.status !== "approved";
            return (
              <li key={s} className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full border",
                  done ? "border-emerald-600 bg-emerald-600 text-white" : current ? "border-foreground" : failed && i === at ? "border-red-600 text-red-600" : "border-border")}>
                  {done ? <CheckIcon weight="bold" className="h-2.5 w-2.5" /> : current && active ? <CircleNotchIcon className="h-2.5 w-2.5 animate-spin" /> : failed && i === at ? <XIcon weight="bold" className="h-2.5 w-2.5" /> : null}
                </span>
                <span className={cn("truncate text-[11.5px]", done || current ? "text-foreground" : "text-muted-foreground")}>{s}</span>
                {i < STEPS.length - 1 && <span className={cn("h-px flex-1", done ? "bg-emerald-600/50" : "bg-border")} />}
              </li>
            );
          })}
        </ol>

        {active && <p className="mt-2.5 line-clamp-2 text-[12.5px] text-muted-foreground"><span className="cl-shimmer">{lastEvent ?? (job.status === "queued" ? "En file" : "Se met au travail…")}</span></p>}
        {job.status === "failed" && job.error && <p className="mt-2.5 line-clamp-3 text-[12.5px] text-red-700 dark:text-red-400">{job.error}</p>}
        {job.critique && job.status === "review" && (
          <p className="mt-2.5 text-[12.5px] leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">{job.critique.agent_name} :</span> {job.critique.summary}</p>
        )}

        {note !== null ? (
          <div className="mt-3">
            <textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Ce qu'il faut changer"
              className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-[13px] outline-none focus:border-foreground/30" />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button onClick={() => setNote(null)} className="rounded-full px-3 py-1 text-[12.5px] text-muted-foreground hover:text-foreground">Annuler</button>
              <button disabled={!note.trim() || !!busy} onClick={async () => { if (await act("revise", () => cb("POST", `/jobs/${job.id}/revise`, { note }), "Renvoyé à l'agent")) setNote(null); }}
                className="rounded-full bg-foreground px-3 py-1 text-[12.5px] font-medium text-background disabled:opacity-40">Renvoyer</button>
            </div>
          </div>
        ) : (job.status === "review" || job.status === "failed" || job.status === "approved") && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {job.status === "review" && (
              <button disabled={!!busy} onClick={() => void act("approve", () => cb("POST", `/jobs/${job.id}/approve`, {}), "Validé")}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-foreground px-3 text-[12.5px] font-medium text-background disabled:opacity-40">
                <CheckIcon className="h-3.5 w-3.5" />Valider
              </button>
            )}
            <button disabled={!!busy} onClick={() => setNote("")} className="h-7 rounded-full border border-border px-3 text-[12.5px] hover:bg-accent">Demander des changements</button>
            {job.status === "review" && !job.critique && (
              <button disabled={!!busy} onClick={() => void act("critique", () => cb("POST", `/jobs/${job.id}/critique`, {}), "Critique faite")} className="h-7 rounded-full px-2.5 text-[12.5px] text-muted-foreground hover:text-foreground">
                {busy === "critique" ? "Critique…" : "Faire critiquer"}
              </button>
            )}
            {job.status !== "approved" && <button disabled={!!busy} onClick={() => void reject()} className="ml-auto h-7 rounded-full px-2.5 text-[12.5px] text-muted-foreground hover:text-red-700">Rejeter</button>}
          </div>
        )}
      </div>
    </div>
  );
}

const DONE = new Set(["approved"]);
const DEAD = new Set(["failed", "rejected", "cancelled"]);

/** Une mission de la direction artistique : ses travaux et leurs vignettes. */
export function MissionCard({ mission, team, artifacts, assets, onOpen }: { mission: Mission; team: TeamMember[]; artifacts: Artifact[]; assets: Record<string, string>; onOpen: (id: string) => void }) {
  const { act, busy } = useCbAction();
  const jobs = mission.jobs.filter((j) => j.status !== "cancelled" || mission.status === "cancelled");
  const produced = jobs.filter((j) => j.status === "review" || j.status === "approved").length;
  const approved = jobs.filter((j) => DONE.has(j.status)).length;
  const live = mission.status === "running" || mission.status === "blocked";
  return (
    <div className="rounded-xl border border-border bg-background">
      <div className="flex items-start gap-2.5 px-3.5 pt-3">
        <FlagIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-medium">{mission.title}</span>
            <span className={cn("shrink-0 rounded-full border px-2 py-px text-[11px]",
              mission.status === "done" ? "border-emerald-600/30 text-emerald-700 dark:text-emerald-400"
                : mission.status === "blocked" || mission.status === "failed" ? "border-red-600/30 text-red-700 dark:text-red-400"
                  : mission.status === "review" ? "border-amber-500/40 text-amber-700 dark:text-amber-400" : "border-border text-muted-foreground")}>
              {MISSION_LABEL[mission.status]}
            </span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted-foreground">{mission.goal}</p>
        </div>
        {live && (
          <button onClick={() => void act("cancel", () => cb("POST", `/missions/${mission.id}/cancel`, {}), "Mission arrêtée")} disabled={!!busy} title="Arrêter la mission" aria-label="Arrêter la mission"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><PauseIcon className="h-3.5 w-3.5" /></button>
        )}
      </div>
      <div className="mx-3.5 mt-2.5 flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div className="absolute inset-y-0 left-0 rounded-full bg-foreground/25 transition-[width] duration-500" style={{ width: `${jobs.length ? (produced / jobs.length) * 100 : 0}%` }} />
          <div className="absolute inset-y-0 left-0 rounded-full bg-foreground/70 transition-[width] duration-500" style={{ width: `${jobs.length ? (approved / jobs.length) * 100 : 0}%` }} />
        </div>
        <span className="tabular-nums">{approved}/{jobs.length} validés</span>
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-2 px-3.5 pb-3">
        {jobs.map((j) => {
          const a = j.artifact_id ? artifacts.find((x) => x.id === j.artifact_id) : undefined;
          const member = team.find((m) => m.agent_id === j.agent_id)?.agent ?? team.find((m) => m.role === j.role)?.agent ?? null;
          return (
            <li key={j.id}>
              <button disabled={!a} onClick={() => a && onOpen(a.id)} className="group block w-full text-left disabled:cursor-default">
                <div className="relative aspect-[16/10] overflow-hidden rounded-lg border border-border/70 bg-muted">
                  {a?.content ? <ArtifactView artifact={a} content={a.content} assets={assets} thumb className="pointer-events-none" />
                    : <div className="grid h-full place-items-center">{j.status === "running" ? <CircleNotchIcon className="h-4 w-4 animate-spin text-muted-foreground" /> : DEAD.has(j.status) ? <XIcon className="h-4 w-4 text-muted-foreground" /> : <span className="text-[11px] text-muted-foreground">{JOB_LABEL[j.status]}</span>}</div>}
                  {j.critique?.score !== undefined && <Score value={j.critique.score} className="absolute right-1 top-1" />}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <AgentFace agent={member} className="h-4 w-4" />
                  <span className={cn("min-w-0 flex-1 truncate text-[11.5px]", DEAD.has(j.status) && "text-muted-foreground line-through")}>{j.title}</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { Link } from "react-router-dom";
import { CheckIcon, CircleNotchIcon, FlagIcon, PauseIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { cl, MISSION_LABEL, ROLE_LABEL, TASK_LABEL, type Mission, type MissionStep, type TeamMember } from "../api";
import { AgentFace, useAction, useConfirm } from "../ui";

// Une mission de l'orchestrateur : ses étapes, qui les tient, où elles en
// sont. Les étapes qui attendent une autre le disent.

const DONE = new Set(["merged"]);
const DEAD = new Set(["failed", "rejected", "cancelled"]);
const ACTIVE = new Set(["queued", "running", "checking"]);

function StepIcon({ s }: { s: MissionStep }) {
  if (DONE.has(s.status)) return <CheckIcon weight="bold" className="h-3 w-3 text-emerald-600" />;
  if (DEAD.has(s.status)) return <XIcon weight="bold" className="h-3 w-3 text-red-600" />;
  if (s.status === "running" || s.status === "checking") return <CircleNotchIcon className="h-3 w-3 animate-spin text-foreground" />;
  if (s.status === "review") return <span className="h-2 w-2 rounded-full bg-amber-500" />;
  return <span className="h-2 w-2 rounded-full border border-muted-foreground/60" />;
}

export function MissionCard({ mission, team, base, compact }: { mission: Mission; team: TeamMember[]; base: string; compact?: boolean }) {
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  const steps = mission.tasks.filter((t) => t.status !== "cancelled" || mission.status === "cancelled");
  const done = steps.filter((t) => DONE.has(t.status)).length;
  const live = mission.status === "running" || mission.status === "blocked";
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const titleOf = new Map(mission.tasks.map((t) => [t.id, t.title]));

  async function cancel() {
    if (!(await ask({ title: "Arrêter la mission ?", body: "Les étapes pas encore à valider sont annulées. Ce qui est déjà fusionné reste.", confirm: "Arrêter", danger: true }))) return;
    await act("cancel", () => cl("POST", `/missions/${mission.id}/cancel`), "Mission arrêtée");
  }

  return (
    <div className="rounded-xl border border-border bg-background">
      {dialog}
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
          {!compact && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted-foreground">{mission.goal}</p>}
        </div>
        {live && (
          <button onClick={() => void cancel()} disabled={!!busy} title="Arrêter la mission" aria-label="Arrêter la mission"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground">
            <PauseIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="mx-3.5 mt-2.5 flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-foreground/70 transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className="tabular-nums">{done}/{steps.length}</span>
      </div>
      <ol className="mt-2 space-y-0.5 px-2 pb-2">
        {steps.map((s) => {
          const member = team.find((m) => m.agent_id === s.agent_id);
          const waits = s.status === "draft" || s.status === "queued" ? s.depends_on.filter((d) => titleOf.has(d) && !DONE.has(mission.tasks.find((t) => t.id === d)?.status ?? "")) : [];
          return (
            <li key={s.id}>
              <Link to={`${base}/tasks/${s.id}`} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 text-[12.5px] hover:bg-accent/50">
                <span className="grid h-4 w-4 shrink-0 place-items-center"><StepIcon s={s} /></span>
                <span className={cn("min-w-0 flex-1 truncate", DEAD.has(s.status) && "text-muted-foreground line-through")}>{s.title}</span>
                {waits.length > 0 && ACTIVE.has(s.status) === false && <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">attend {waits.length}</span>}
                <span className="shrink-0 text-[11px] text-muted-foreground">{s.status === "draft" || s.status === "queued" ? ROLE_LABEL[s.role] ?? s.role : TASK_LABEL[s.status]}</span>
                {member?.agent && <AgentFace agent={member.agent} className="h-4 w-4" />}
              </Link>
            </li>
          );
        })}
      </ol>
      {mission.summary && mission.status === "done" && !compact && <p className="border-t border-border px-3.5 py-2.5 text-[12.5px] text-muted-foreground">{mission.summary}</p>}
    </div>
  );
}

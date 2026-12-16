import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CaretDownIcon, CheckIcon, CircleNotchIcon, WarningIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { cl, type ClTask, type TeamMember } from "../api";
import { agentOf } from "../tabs/Tasks";
import { AgentFace, useAction, useConfirm } from "../ui";

// Une tâche d'agent dans la discussion du Studio : où elle en est (code, CI,
// relecture, validation, en ligne), ce que l'agent fait en ce moment, les
// fichiers touchés, et les gestes de la personne (aperçu, valider, renvoyer).

const STEPS = ["Code", "CI", "Relecture", "Validation", "En ligne"] as const;

function stepOf(t: ClTask): { at: number; failed: boolean; waiting: boolean } {
  switch (t.status) {
    case "draft": case "queued": return { at: 0, failed: false, waiting: true };
    case "running": return { at: 0, failed: false, waiting: false };
    case "checking": return { at: 1, failed: false, waiting: false };
    case "review": return { at: t.ai_review ? 3 : 2, failed: false, waiting: false };
    case "merged": return { at: 5, failed: false, waiting: false };
    case "failed": return { at: t.ci_run_id ? 1 : 0, failed: true, waiting: false };
    default: return { at: 0, failed: true, waiting: false };
  }
}

const ACTIVE = new Set(["queued", "running", "checking"]);

export function filesOfDiff(diff: string): string[] {
  const out: string[] = [];
  for (const m of diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) out.push(m[2]!);
  return out;
}

export function TaskCard({ task, team, base, onPreview, previewing }: {
  task: ClTask; team: TeamMember[]; base: string; onPreview: (t: ClTask, url: string) => void; previewing: boolean;
}) {
  const agent = agentOf(task, team);
  const { at, failed, waiting } = stepOf(task);
  const active = ACTIVE.has(task.status);
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  const [note, setNote] = useState<string | null>(null);
  const live = useQuery({
    queryKey: ["cl", "task", task.id],
    enabled: active,
    queryFn: () => cl<{ events: Array<{ kind: string; text: string }> }>("GET", `/tasks/${task.id}`),
    refetchInterval: 2000,
  });
  const files = useQuery({
    queryKey: ["cl", "task-files", task.id, task.head_sha],
    enabled: (task.status === "review" || task.status === "merged") && task.files_changed > 0,
    queryFn: () => cl<{ diff: string }>("GET", `/tasks/${task.id}/diff`).then((r) => filesOfDiff(r.diff)),
    staleTime: Infinity,
  });
  const lastEvent = [...(live.data?.events ?? [])].reverse().find((e) => e.kind !== "status")?.text;
  const risky = task.locked_violations.length > 0 || (task.destructive_migrations ?? []).length > 0;

  async function approve() {
    if (risky && !(await ask({
      title: "Valider malgré les alertes ?",
      body: [(task.destructive_migrations ?? []).length ? "Une migration supprime ou réécrit des données." : null, task.locked_violations.length ? "Le noyau verrouillé du template est modifié." : null].filter(Boolean).join(" "),
      confirm: "Valider et fusionner", danger: true,
    }))) return;
    await act("approve", () => cl("POST", `/tasks/${task.id}/approve`, { force: risky }), "Fusionnée dans main : l'aperçu se met à jour");
  }

  const [open, setOpen] = useState(false);
  const stepLabel = task.status === "merged" ? "En ligne" : waiting ? "En file" : failed ? `Échec · ${STEPS[Math.min(at, 4)]}` : STEPS[Math.min(at, 4)];
  const line =
    waiting ? (task.depends_on?.length ? "Attend la fusion d'une autre tâche." : "Un agent va la prendre.")
    : active ? (task.status === "checking" ? "La CI vérifie la branche." : lastEvent ?? "L'agent lit le code.")
    : failed ? task.error ?? "Échec."
    : task.status === "review" ? (task.ai_review ? `${task.ai_review.verdict === "approve" ? "Relecture favorable" : "Relecture avec réserves"} : ${task.ai_review.summary}` : "À relire et valider.")
    : task.status === "merged" ? "Dans main, visible dans l'aperçu."
    : null;
  const preview = async () => { const r = await act("preview", () => cl<{ url: string }>("POST", `/tasks/${task.id}/preview`, {})); if (r?.url) onPreview(task, r.url); };
  const chip = "inline-flex h-7 items-center rounded-full px-3 text-[12px] font-medium disabled:opacity-40";

  return (
    <div className={cn("rounded-xl border bg-card px-3 py-2.5", task.status === "review" ? "border-foreground/25" : "border-border/70")}>
      {dialog}
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 text-left">
        <span className="grid h-4 w-4 shrink-0 place-items-center">
          {active && !waiting ? <CircleNotchIcon className="h-3.5 w-3.5 animate-spin text-[#257de0] dark:text-[#338ced]" />
            : failed ? <WarningIcon className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
            : task.status === "merged" ? <CheckIcon weight="bold" className="h-3.5 w-3.5 text-emerald-600" />
            : <span className={cn("h-1.5 w-1.5 rounded-full", task.status === "review" ? "bg-amber-500" : "bg-muted-foreground/50")} />}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{task.title}</span>
        <span className={cn("shrink-0 text-[11.5px]", failed ? "text-red-700 dark:text-red-400" : task.status === "review" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{stepLabel}</span>
        <AgentFace agent={agent} className="h-5 w-5" />
        <CaretDownIcon className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {/* Les étapes, en un trait */}
      <div className="mt-2 flex gap-[3px] pl-[26px]">
        {STEPS.map((label, i) => (
          <div key={label} title={label} className={cn(
            "h-[3px] flex-1 rounded-full",
            i < at ? "bg-foreground/60" : i === at && failed ? "bg-[#dc3c3d]" : i === at && !waiting ? "animate-pulse bg-[#257de0] dark:bg-[#338ced]" : "bg-muted-foreground/20",
          )} />
        ))}
      </div>

      {line && !open && <div title={line} className={cn("mt-1.5 truncate pl-[26px] text-[12px]", failed ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>{line}</div>}

      {/* Le détail, à la demande */}
      {open && (
        <div className="mt-2 space-y-1.5 pl-[26px] text-[12.5px]">
          <div className="flex gap-[3px] text-[10.5px] text-muted-foreground">{STEPS.map((l, i) => <span key={l} className={cn("flex-1 truncate", i === at && !waiting && "font-medium text-foreground")}>{l}</span>)}</div>
          {line && <div className={cn("whitespace-pre-wrap break-words", failed ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>{line}</div>}
          {risky && task.status === "review" && (
            <div className="text-red-700 dark:text-red-400">{(task.destructive_migrations ?? []).length ? "Migration destructive. " : ""}{task.locked_violations.length ? "Noyau verrouillé modifié." : ""}</div>
          )}
          {(files.data ?? []).length > 0 && (
            <div>
              {files.data!.slice(0, 8).map((f) => <div key={f} className="truncate font-mono text-[11.5px] text-muted-foreground">{f}</div>)}
              {files.data!.length > 8 && <div className="text-muted-foreground">et {files.data!.length - 8} autre{files.data!.length - 8 > 1 ? "s" : ""}</div>}
            </div>
          )}
          <div className="flex items-center gap-3 pt-0.5 text-[12px]">
            <Link to={`${base}/tasks/${task.id}`} className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">Tous les détails</Link>
            {active && <button onClick={() => act("cancel", () => cl("POST", `/tasks/${task.id}/cancel`, {}))} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><XIcon className="h-3 w-3" />Annuler la tâche</button>}
          </div>
        </div>
      )}

      {/* Les gestes utiles maintenant */}
      {note !== null ? (
        <div className="mt-2 space-y-2 pl-[26px]">
          <textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce que l'agent doit reprendre"
            className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-foreground/30" />
          <div className="flex justify-end gap-2">
            <button className="rounded-full px-3 py-1.5 text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setNote(null)}>Annuler</button>
            <button disabled={!note.trim() || busy === "revise"} className="rounded-full bg-foreground px-3.5 py-1.5 text-[12.5px] font-medium text-background disabled:opacity-40"
              onClick={async () => { if (await act("revise", () => cl("POST", `/tasks/${task.id}/revise`, { note }), "Renvoyée à l'agent") !== undefined) setNote(null); }}>Renvoyer</button>
          </div>
        </div>
      ) : (task.status === "review" || task.status === "failed" || (task.branch && task.status !== "merged" && !waiting)) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[26px]">
          {task.status === "review" && (
            <button disabled={busy === "approve"} onClick={() => void approve()} className={cn(chip, "bg-foreground text-background")}>{busy === "approve" ? "Fusion…" : "Valider"}</button>
          )}
          {task.status === "failed" && (
            <button disabled={busy === "start"} onClick={() => act("start", () => cl("POST", `/tasks/${task.id}/start`, {}), "Relancée")} className={cn(chip, "bg-foreground text-background")}>Relancer</button>
          )}
          {task.branch && (
            <button disabled={busy === "preview"} onClick={() => void preview()}
              className={cn(chip, "border", previewing ? "border-[#257de0]/50 text-[#257de0] dark:text-[#338ced]" : "border-border hover:bg-accent")}>
              {previewing ? "Aperçu en cours" : busy === "preview" ? "Démarrage…" : "Essayer"}
            </button>
          )}
          {task.status === "review" && <button onClick={() => setNote("")} className={cn(chip, "border border-border hover:bg-accent")}>Renvoyer</button>}
          {task.status === "review" && !task.ai_review && (
            <button disabled={busy === "review"} onClick={() => act("review", () => cl("POST", `/tasks/${task.id}/review`, {}), "Relecture terminée")} className={cn(chip, "border border-border hover:bg-accent")}>
              {busy === "review" ? "Relecture…" : "Faire relire"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

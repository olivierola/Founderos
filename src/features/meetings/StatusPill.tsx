import { cn } from "@/lib/utils";
import { LIVE, STATUS_LABEL, type MeetingStatus } from "./api";

/** L'état d'une réunion, en pastille (vert en direct, rouge en échec, bleu prévue). */
export function StatusPill({ status }: { status: MeetingStatus }) {
  const live = LIVE.has(status);
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide",
      live ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        : status === "failed" ? "bg-red-500/10 text-red-700 dark:text-red-400"
          : status === "scheduled" ? "bg-sky-500/10 text-sky-700 dark:text-sky-400"
            : "bg-muted text-muted-foreground",
    )}>
      {live && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {STATUS_LABEL[status]}
    </span>
  );
}

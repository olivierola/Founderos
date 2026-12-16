import { useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ago, TASK_LABEL, useActivity, type ActivityItem } from "./api";
import { Stagger, StaggerItem } from "./motion";
import { Status } from "./ui";

// L'activité en direct de l'application, dans la barre du haut : la dernière
// chose qui s'est passée défile à la place de la précédente ; un clic ouvre le
// fil complet.

export const KIND_LABEL: Record<ActivityItem["kind"], string> = { task: "Tâche", ci: "CI", deploy: "Déploiement", release: "Release", scan: "Sécurité" };

export function activityLink(base: string, a: ActivityItem) {
  switch (a.kind) {
    case "task": return `${base}/tasks/${a.ref_id}`;
    case "ci": return `${base}/ci/${a.ref_id}`;
    case "deploy": return `${base}/deploy`;
    case "release": return `${base}/releases`;
    case "scan": return `${base}/security`;
  }
}

const RUNNING = new Set(["running", "checking", "queued", "building", "deploying", "migrating", "starting", "drafting"]);

export function activityStatus(a: ActivityItem) {
  return <Status value={a.status} label={a.kind === "release" ? "publiée" : a.kind === "task" && a.status in TASK_LABEL ? TASK_LABEL[a.status as keyof typeof TASK_LABEL] : undefined} />;
}

export function LiveTicker({ appId, base, className }: { appId: string; base: string; className?: string }) {
  const { data } = useActivity(appId);
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const items = data ?? [];
  const last = items[0];
  if (!last) return null;
  const busy = items.some((a) => RUNNING.has(a.status));
  const fresh = Date.now() - new Date(last.at).getTime() < 15 * 60_000;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={cn("flex min-w-0 max-w-[420px] items-center gap-2 overflow-hidden rounded-full px-2.5 py-1 text-[12.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground", className)}>
          <span className="relative grid h-2 w-2 shrink-0 place-items-center">
            {busy && !reduce && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-500/60" />}
            <span className={cn("relative h-1.5 w-1.5 rounded-full", busy ? "bg-sky-500" : fresh ? "bg-emerald-500" : "bg-muted-foreground/40")} />
          </span>
          <span className="relative h-[18px] min-w-0 flex-1 overflow-hidden">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span key={`${last.kind}-${last.ref_id}-${last.status}`} className="absolute inset-0 truncate text-left"
                initial={reduce ? false : { y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={reduce ? undefined : { y: -14, opacity: 0 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
                {last.title}<span className="text-muted-foreground/70"> · {ago(last.at)}</span>
              </motion.span>
            </AnimatePresence>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[420px] p-0">
        <div className="flex items-center border-b border-border/60 px-4 py-2.5 text-[13px] font-medium">
          Activité<span className="ml-auto text-[11.5px] font-normal text-muted-foreground">en direct</span>
        </div>
        <Stagger as="ul" className="max-h-[420px] overflow-y-auto py-1 scrollbar-hide">
          {items.slice(0, 14).map((a, i) => (
            <StaggerItem as="li" key={`${a.kind}-${a.ref_id}-${i}`}>
              <Link to={activityLink(base, a)} onClick={() => setOpen(false)} className="flex items-center gap-3 px-4 py-2 text-[12.5px] hover:bg-accent/50">
                <span className="w-[74px] shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{KIND_LABEL[a.kind]}</span>
                <span className="min-w-0 flex-1 truncate">{a.title}</span>
                {activityStatus(a)}
                <span className="w-14 shrink-0 text-right text-[11.5px] text-muted-foreground">{ago(a.at)}</span>
              </Link>
            </StaggerItem>
          ))}
        </Stagger>
      </PopoverContent>
    </Popover>
  );
}

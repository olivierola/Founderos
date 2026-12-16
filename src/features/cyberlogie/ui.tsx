import { useCallback, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AgentIdentity } from "@/components/AgentIdentity";
import { cn } from "@/lib/utils";
import type { AgentRef, ClEnv } from "./api";
import { cleanLines, LogLine } from "./logcolor";

// Les petites briques communes des onglets de Cyberlogie.

const TONE: Record<string, string> = {
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  run: "bg-sky-500/12 text-sky-700 dark:text-sky-400",
  wait: "bg-amber-500/14 text-amber-700 dark:text-amber-400",
  ko: "bg-red-500/12 text-red-700 dark:text-red-400",
  off: "bg-muted text-muted-foreground",
};

const STATUS_TONE: Record<string, keyof typeof TONE> = {
  ready: "ok", running: "ok", passed: "ok", live: "ok", merged: "ok", verified: "ok", approved: "ok", approve: "ok",
  creating: "run", starting: "run", deploying: "run", building: "run", migrating: "run", queued: "run", checking: "run",
  review: "wait", awaiting_approval: "wait", pending: "wait", draft: "off", drafting: "run", warning: "wait", changes: "wait",
  error: "ko", failed: "ko", rejected: "ko",
  stopped: "off", cancelled: "off", superseded: "off", skipped: "off", archived: "off",
};

export const STATUS_LABEL: Record<string, string> = {
  ready: "Prête", running: "En ligne", passed: "Verte", live: "En ligne", merged: "Fusionnée", verified: "Vérifié", approved: "Validée",
  creating: "Création", starting: "Démarrage", deploying: "Déploiement", building: "Build", migrating: "Migrations", queued: "En file", checking: "CI",
  review: "À valider", awaiting_approval: "À valider", pending: "En attente", draft: "Brouillon", drafting: "Rédaction", warning: "À surveiller",
  error: "Erreur", failed: "Échec", rejected: "Rejetée", stopped: "Arrêté", cancelled: "Annulé", superseded: "Remplacé", skipped: "Sauté", archived: "Archivée",
  approve: "Favorable", changes: "Changements",
};

export function Status({ value, label, className }: { value: string; label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide", TONE[STATUS_TONE[value] ?? "off"], className)}>
      {label ?? STATUS_LABEL[value] ?? value}
    </span>
  );
}

export function Panel({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cn("rounded-xl border border-border/70 bg-card", className)}>
      {(title || actions) && (
        <div className="flex min-h-[48px] items-center gap-3 border-b border-border/60 px-4 py-2.5">
          <div className="min-w-0 flex-1 text-[13px] font-medium">{title}</div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border/80 px-6 py-10 text-center text-[13px] text-muted-foreground">
      <div className="mx-auto max-w-[52ch]">{children}</div>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[12px]", className)}>{children}</span>;
}

/** Une sortie de commande ou un journal. */
export function LogBox({ text, className }: { text: string; className?: string }) {
  return (
    <pre className={cn("max-h-[420px] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-zinc-950 p-3 font-mono text-[11.5px] leading-relaxed text-zinc-200 scrollbar-hide", className)}>
      {text ? cleanLines(text.split("\n")).map((l, i) => <div key={i}><LogLine text={l} /></div>) : "Rien pour l'instant."}
    </pre>
  );
}

/** Un encadré : information, attention, danger. Bordure seule, pas d'aplat criard. */
export function Callout({ tone = "info", title, children, className }: { tone?: "info" | "warn" | "danger"; title?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn(
      "rounded-xl border px-4 py-3 text-[13px]",
      tone === "warn" && "border-amber-500/40 bg-amber-500/[0.04]",
      tone === "danger" && "border-red-500/40 bg-red-500/[0.04] text-red-800 dark:text-red-300",
      tone === "info" && "border-border/80 bg-muted/30",
      className,
    )}>
      {title && <div className="font-medium">{title}</div>}
      {children && <div className={cn(title && "mt-0.5", "text-[12.5px] leading-relaxed", tone !== "danger" && "text-muted-foreground")}>{children}</div>}
    </div>
  );
}

/** Un indicateur : libellé en capitales, valeur, précision. */
export function Stat({ label, value, hint, className }: { label: string; value: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-border/70 bg-card px-4 py-3", className)}>
      <div className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-1 text-[22px] font-semibold tracking-tight tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** L'avatar d'un agent de Cyberpo. */
/** Le visage d'un agent, tel que le studio d'avatars de Cyberpo l'a fait (robot, humain 3D ou portrait). La taille suit la classe h-N. */
export function AgentFace({ agent, className }: { agent: Pick<AgentRef, "name" | "avatar_url" | "id"> | null | undefined; className?: string }) {
  const size = Math.round(Number(className?.match(/(?:^|\s)h-(\d+(?:\.5)?)(?:\s|$)/)?.[1] ?? 6) * 4);
  return (
    <span className={cn("inline-grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-muted", className)} title={agent?.name}>
      <AgentIdentity url={agent?.avatar_url ?? null} seed={agent?.id ?? agent?.name ?? "agent"} size={size} rounded="rounded-full" interactive={false} />
    </span>
  );
}

/** Un choix entre quelques valeurs, sur une ligne. */
export function Segmented<T extends string>({ value, options, onChange, className }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn("inline-flex rounded-lg border border-border bg-background p-0.5", className)} role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}
          className={cn("rounded-md px-2.5 py-1 text-[12.5px] transition-colors", o.value === value ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Le choix de l'environnement (Base, Observabilité, Business). */
export function EnvSelect({ envs, value, onChange, include = ["preview", "staging", "production"] }: { envs: ClEnv[] | undefined; value: string | undefined; onChange: (id: string) => void; include?: Array<ClEnv["kind"]> }) {
  const list = (envs ?? []).filter((e) => include.includes(e.kind));
  return (
    <select className="h-9 rounded-lg border border-border bg-background px-3 text-[13px]" value={value ?? ""} onChange={(e) => onChange(e.target.value)} aria-label="Environnement">
      {list.map((e) => <option key={e.id} value={e.id}>{e.name}{e.status === "running" ? "" : " (arrêté)"}</option>)}
    </select>
  );
}

/** L'environnement à montrer par défaut : celui choisi, sinon production puis staging en ligne. */
export function pickEnv(envs: ClEnv[] | undefined, chosen: string | null, order: Array<ClEnv["kind"]> = ["production", "staging", "preview"]): ClEnv | undefined {
  if (!envs?.length) return undefined;
  return envs.find((e) => e.id === chosen)
    ?? order.map((k) => envs.find((e) => e.kind === k && e.status === "running")).find(Boolean)
    ?? envs.find((e) => e.kind === order[0]);
}

/** Une action qui appelle l'API, montre l'erreur, et rafraîchit les données de Cyberlogie. */
export function useAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  async function act<T>(key: string, fn: () => Promise<T>, done?: string): Promise<T | undefined> {
    setBusy(key);
    try {
      const r = await fn();
      if (done) toast.success(done);
      await qc.invalidateQueries({ queryKey: ["cl"] });
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }
  return { act, busy };
}

interface ConfirmOptions { title: string; body?: ReactNode; confirm?: string; danger?: boolean }

/** Une confirmation dans une vraie fenêtre (pas window.confirm). Rend [la fenêtre, demander]. */
export function useConfirm(): [ReactNode, (o: ConfirmOptions) => Promise<boolean>] {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => { resolver.current = resolve; setOpts(o); }), []);
  const close = (v: boolean) => { resolver.current?.(v); resolver.current = null; setOpts(null); };
  const node = (
    <Dialog open={!!opts} onOpenChange={(o) => { if (!o) close(false); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{opts?.title}</DialogTitle>
          {opts?.body && <DialogDescription asChild><div className="text-[13px] leading-relaxed">{opts.body}</div></DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>Annuler</Button>
          <Button variant={opts?.danger ? "destructive" : "default"} onClick={() => close(true)}>{opts?.confirm ?? "Confirmer"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return [node, ask];
}

// ── Les graphiques (une série, une teinte, survol par barre) ─────────────────

/** Des barres pour une série dans le temps (requêtes par minute, inscriptions par jour). */
export function SeriesBars({ data, label, format, height = 160, unit }: {
  data: Array<{ x: string; y: number; detail?: string }>; label: string; format?: (x: string) => string; height?: number; unit?: string;
}) {
  if (!data.length) return <p className="py-6 text-center text-[12.5px] text-muted-foreground">Pas encore de données.</p>;
  return (
    <div className="text-[#257de0] dark:text-[#338ced]" style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -18 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
          <XAxis dataKey="x" tickLine={false} axisLine={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} tickFormatter={format} minTickGap={24} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} width={44} />
          <Tooltip
            cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0]!.payload as { x: string; y: number; detail?: string };
              return (
                <div className="rounded-lg border border-border bg-popover px-3 py-2 text-[12px] text-popover-foreground shadow-sm">
                  <div className="text-muted-foreground">{format ? format(p.x) : p.x}</div>
                  <div className="font-medium tabular-nums">{p.y}{unit ? ` ${unit}` : ""}</div>
                  {p.detail && <div className="text-muted-foreground">{p.detail}</div>}
                </div>
              );
            }}
          />
          <Bar dataKey="y" fill="currentColor" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** La santé minute par minute : une case par contrôle, avec son libellé au survol. */
export function HealthStrip({ checks }: { checks: Array<{ t: number; ok: boolean; ms: number }> }) {
  if (!checks.length) return <p className="text-[12.5px] text-muted-foreground">Pas encore de contrôle (un par minute).</p>;
  return (
    <div>
      <div className="flex h-7 items-stretch gap-[2px]" role="img" aria-label={`${checks.filter((c) => c.ok).length} contrôles réussis sur ${checks.length}`}>
        {checks.map((c) => (
          <span key={c.t} title={`${new Date(c.t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · ${c.ok ? `OK, ${c.ms} ms` : "en échec"}`}
            className={cn("min-w-[3px] flex-1 rounded-[2px]", c.ok ? "bg-[#0aac23]" : "bg-[#dc3c3d]")} />
        ))}
      </div>
      <div className="mt-1.5 flex items-center gap-4 text-[11.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px] bg-[#0aac23]" />Sain</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px] bg-[#dc3c3d]" />En échec</span>
      </div>
    </div>
  );
}

export const field = "h-9 w-full rounded-lg border border-border bg-background px-3 text-[13px] outline-none focus:border-foreground/30";
export const area = "w-full rounded-lg border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-foreground/30";

/** Un interrupteur. */
export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40", checked ? "bg-foreground" : "bg-muted-foreground/25")}
    >
      <span className={cn("inline-block h-4 w-4 rounded-full bg-background transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

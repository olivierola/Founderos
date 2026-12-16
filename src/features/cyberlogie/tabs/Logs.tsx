import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DownloadSimpleIcon, MagnifyingGlassIcon, PauseIcon, PlayIcon, WrenchIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cl, fixTask, useEnvs } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { cleanLines, LogLine } from "../logcolor";
import { Empty, EnvSelect, pickEnv, Segmented, useAction } from "../ui";

// Les journaux d'un environnement : en direct ou en pause, filtrés par
// niveau, cherchés, téléchargés. Une ligne d'erreur peut partir à un agent.

type Level = "all" | "error" | "warn";
const ERROR = /(\berror\b|exception|unhandled|⨯|\bfatal\b|ECONNREFUSED|ETIMEDOUT|\s5\d\d\s)/i;
const WARN = /(\bwarn(ing)?\b|deprecat)/i;
const levelOf = (l: string): Level => (ERROR.test(l) ? "error" : WARN.test(l) ? "warn" : "all");

export function LogsTab({ app, base }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const env = pickEnv(envs, chosen, ["preview", "staging", "production"]);
  const [level, setLevel] = useState<Level>("all");
  const [q, setQ] = useState("");
  const [paused, setPaused] = useState(false);
  const [tail, setTail] = useState<"500" | "2000">("500");
  const { act } = useAction();
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ["cl", "logs", env?.id, "explorer", tail],
    enabled: !!env && env.status !== "stopped",
    queryFn: () => cl<{ logs: string[] }>("GET", `/environments/${env!.id}/logs?tail=${tail}`).then((r) => r.logs),
    refetchInterval: paused ? false : 2000,
    select: cleanLines,
  });
  const lines = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).map((text, i) => ({ i, text, level: levelOf(text) }))
      .filter((l) => (level === "all" || l.level === level) && (!needle || l.text.toLowerCase().includes(needle)));
  }, [data, level, q]);
  const counts = useMemo(() => ({ error: (data ?? []).filter((l) => levelOf(l) === "error").length, warn: (data ?? []).filter((l) => levelOf(l) === "warn").length }), [data]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!paused) box.current?.scrollTo({ top: box.current.scrollHeight }); }, [lines.length, paused]);

  function download() {
    const blob = new Blob([(data ?? []).join("\n")], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${app.slug}-${env?.name ?? "env"}-${new Date().toISOString().slice(0, 19)}.log`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function fix(line: string, i: number) {
    const context = (data ?? []).slice(Math.max(0, i - 8), i + 6).join("\n");
    const r = await act(`fix-${i}`, () => fixTask(app.id, `Corriger : ${line.replace(/\s+/g, " ").slice(0, 120)}`, `Une erreur apparaît dans le journal de l'environnement ${env?.name}. Trouve la cause dans le code, corrige-la et ajoute un test qui la reproduit.\n\nLa ligne :\n${line}\n\nAutour :\n${context}`), "Tâche de correction créée");
    if (r) navigate(`${base}/tasks/${r.task.id}`);
  }

  return (
    <PageShell>
      <PageHeader
        title="Journaux"
        description="La sortie du serveur de chaque environnement, en direct."
        actions={<EnvSelect envs={envs} value={env?.id} onChange={setChosen} />}
      />
      {!env ? null : env.status === "stopped" ? <Empty>{env.name} ne tourne pas.</Empty> : (
        <div className="overflow-hidden rounded-xl border border-border/70">
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-card px-3 py-2">
            <div className="relative min-w-[220px] flex-1">
              <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans le journal" className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-[12.5px] outline-none focus:border-foreground/30" />
            </div>
            <Segmented value={level} onChange={setLevel} options={[{ value: "all", label: "Tout" }, { value: "error", label: `Erreurs ${counts.error}` }, { value: "warn", label: `Alertes ${counts.warn}` }]} />
            <Segmented value={tail} onChange={setTail} options={[{ value: "500", label: "500 lignes" }, { value: "2000", label: "2 000" }]} />
            <Button size="sm" variant="outline" onClick={() => setPaused((p) => !p)}>{paused ? <><PlayIcon className="h-3.5 w-3.5" />Reprendre</> : <><PauseIcon className="h-3.5 w-3.5" />Pause</>}</Button>
            <Button size="sm" variant="ghost" onClick={download} aria-label="Télécharger"><DownloadSimpleIcon className="h-4 w-4" /></Button>
          </div>
          <div ref={box} className="h-[64vh] overflow-auto bg-zinc-950 py-2 font-mono text-[11.5px] leading-[1.65] text-zinc-300 scrollbar-hide">
            {!lines.length && <div className="px-4 py-6 text-center text-zinc-500">{data?.length ? "Aucune ligne ne correspond." : "Rien pour l'instant."}</div>}
            {lines.map((l) => (
              <div key={l.i} className={cn("group flex gap-3 border-l-2 border-transparent px-3 hover:bg-white/[0.04]", l.level === "error" && "border-red-500/70 bg-red-500/[0.06]", l.level === "warn" && "border-amber-400/60 bg-amber-400/[0.04]")}>
                <span className="w-10 shrink-0 select-none text-right text-zinc-600">{l.i + 1}</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all"><LogLine text={l.text} q={q} /></span>
                {l.level === "error" && (
                  <button onClick={() => void fix(l.text, l.i)} className="invisible shrink-0 self-start rounded px-1.5 font-sans text-[11px] text-zinc-400 hover:text-white group-hover:visible">
                    <WrenchIcon className="mr-1 inline h-3 w-3" />Corriger avec un agent
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 border-t border-border/60 bg-card px-3 py-1.5 text-[11.5px] text-muted-foreground">
            <span className={cn("h-1.5 w-1.5 rounded-full", paused ? "bg-muted-foreground/50" : "animate-pulse bg-[#0aac23]")} />
            {paused ? "En pause" : "En direct"} · {lines.length} ligne{lines.length > 1 ? "s" : ""} affichée{lines.length > 1 ? "s" : ""} sur {data?.length ?? 0}
          </div>
        </div>
      )}
    </PageShell>
  );
}

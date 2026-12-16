import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cl, ago, shortSha, useCiRuns, type CiRun, type CiStep } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Empty, LogBox, Panel, Status, useAction } from "../ui";

const TRIGGER: Record<string, string> = { task: "Tâche", push: "Fusion", manual: "Manuel", deploy: "Déploiement" };

export function PipelinesTab({ app, base, sub }: TabProps) {
  const { data: runs } = useCiRuns(app.id);
  const { act, busy } = useAction();
  const selected = sub ?? runs?.[0]?.id;
  const run = useQuery({
    queryKey: ["cl", "run", selected],
    enabled: !!selected,
    queryFn: () => cl<{ run: CiRun }>("GET", `/ci/${selected}`).then((r) => r.run),
    refetchInterval: (q) => q.state.data && ["queued", "running"].includes(q.state.data.status) ? 2000 : false,
  });
  return (
    <PageShell>
      <PageHeader
        title="Pipelines"
        description="Les étapes de cyber.yaml (installation, types, tests, build) sur chaque branche d'agent et sur main."
        actions={<Button disabled={busy === "run" || app.status !== "ready"} onClick={() => act("run", () => cl("POST", `/apps/${app.id}/ci`, {}), "CI lancée sur main")}>Lancer sur main</Button>}
      />
      {!runs?.length ? <Empty>Aucune CI pour l'instant.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <div className="space-y-1">
            {runs.map((r) => (
              <Link key={r.id} to={`${base}/ci/${r.id}`} className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px]", selected === r.id ? "bg-accent" : "hover:bg-accent/50")}>
                <Status value={r.status} />
                <span className="min-w-0 flex-1 truncate font-mono">{r.ref}</span>
                <span className="text-muted-foreground">{TRIGGER[r.trigger] ?? r.trigger}</span>
                <span className="w-20 text-right text-muted-foreground">{ago(r.created_at)}</span>
              </Link>
            ))}
          </div>
          {run.data && (
            <Panel title={<span className="inline-flex items-center gap-2"><span className="font-mono">{run.data.ref}</span><span className="font-mono text-muted-foreground">{shortSha(run.data.sha)}</span><Status value={run.data.status} /></span>}>
              <CiSteps steps={run.data.steps ?? []} expanded />
            </Panel>
          )}
        </div>
      )}
    </PageShell>
  );
}

export function CiSteps({ steps, expanded }: { steps: CiStep[]; expanded?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="space-y-1.5">
      {steps.map((s) => {
        const show = open === s.name || (expanded && s.status === "failed" && open === null);
        return (
          <div key={s.name}>
            <button onClick={() => setOpen(open === s.name ? "" : s.name)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-accent/50">
              <Status value={s.status} />
              <span className="flex-1 font-medium">{s.name}</span>
              <span className="font-mono text-[11.5px] text-muted-foreground">{s.run}</span>
              <span className="w-16 text-right text-[11.5px] text-muted-foreground">{s.cached ? "cache" : s.duration_ms != null ? `${(s.duration_ms / 1000).toFixed(1)} s` : ""}</span>
            </button>
            {show && s.output && <LogBox text={s.output} className="mt-1" />}
          </div>
        );
      })}
    </div>
  );
}

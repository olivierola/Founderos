import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cl, ago, shortSha, useEnvs, useReleases, type ClApp, type ClEnv, type Deployment, type Release, type Target } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, field, LogBox, Mono, Panel, Status, useAction, useConfirm } from "../ui";

export function DeployTab({ app, workspaceId }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const { data: releases } = useReleases(app.id);
  const { data: targets } = useQuery({ queryKey: ["cl", "targets", workspaceId], queryFn: () => cl<{ targets: Target[] }>("GET", `/targets?workspace_id=${workspaceId}`).then((r) => r.targets) });
  return (
    <PageShell>
      <PageHeader title="Environnements" description="Staging se déploie à chaque fusion dont la CI passe. La production attend votre validation, et une migration destructive y impose une sauvegarde. Un retour arrière repart d'un déploiement passé." />
      <div className="space-y-4">
        {(envs ?? []).filter((e) => e.kind !== "preview").map((e) => <EnvCard key={e.id} env={e} app={app} releases={releases ?? []} target={targets?.find((t) => t.id === (e.target_id ?? app.target_id)) ?? null} />)}
      </div>
    </PageShell>
  );
}

function EnvCard({ env, app, releases, target }: { env: ClEnv; app: ClApp; releases: Release[]; target: Target | null }) {
  const { act, busy } = useAction();
  const [confirmNode, ask] = useConfirm();
  const versionOf = (d: Deployment) => releases.find((r) => r.id === d.release_id)?.version ?? releases.find((r) => r.sha === d.sha)?.version;
  const pending = env.deployments.filter((d) => d.status === "awaiting_approval");

  async function approve(d: Deployment) {
    const destructive = (d.destructive ?? []).length > 0;
    const ok = await ask({
      title: `Mettre ${shortSha(d.sha)} en ${env.name} ?`,
      body: destructive
        ? <>Cette version applique une migration destructive (<span className="font-mono">{d.destructive!.join(", ")}</span>). La base de {env.name} est sauvegardée juste avant ; sans sauvegarde possible, le déploiement s'arrête.</>
        : <>La version remplace celle en ligne. Un retour arrière reste possible depuis cette page.</>,
      confirm: destructive ? "Sauvegarder et déployer" : "Déployer", danger: destructive,
    });
    if (ok) await act(`a${d.id}`, () => cl("POST", `/deployments/${d.id}/approve`, {}), "Validé");
  }
  const [logOf, setLogOf] = useState<string | null>(null);
  const [showRuntime, setShowRuntime] = useState(false);
  const dep = useQuery({
    queryKey: ["cl", "deployment", logOf],
    enabled: !!logOf,
    queryFn: () => cl<{ deployment: Deployment }>("GET", `/deployments/${logOf}`).then((r) => r.deployment),
    refetchInterval: (q) => q.state.data && ["queued", "building", "migrating", "starting"].includes(q.state.data.status) ? 1500 : false,
  });
  const runtime = useQuery({
    queryKey: ["cl", "logs", env.id],
    enabled: showRuntime,
    queryFn: () => cl<{ logs: string[] }>("GET", `/environments/${env.id}/logs?tail=300`).then((r) => r.logs),
    refetchInterval: 3000,
  });
  const live = env.deployments.find((d) => d.status === "live");
  return (
    <>
    {confirmNode}
    <Panel
      title={<span className="inline-flex items-center gap-2 text-[14px]">{env.name}<Status value={env.status} />{env.requires_approval && <span className="text-[11.5px] font-normal text-muted-foreground">validation requise</span>}{target && <span className="text-[11.5px] font-normal text-muted-foreground">sur {target.name}</span>}</span>}
      actions={<>
        {env.status === "running" && env.url && <a href={env.url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline">Ouvrir</Button></a>}
        {env.status === "running"
          ? <Button size="sm" variant="ghost" onClick={() => act("stop", () => cl("POST", `/environments/${env.id}/stop`, {}))}>Arrêter</Button>
          : env.current_deployment_id && <Button size="sm" variant="ghost" disabled={busy === "start"} onClick={() => act("start", () => cl("POST", `/environments/${env.id}/start`, {}))}>Démarrer</Button>}
        <Button size="sm" disabled={busy === "deploy"} onClick={() => act("deploy", () => cl("POST", `/environments/${env.id}/deploy`, {}), env.requires_approval ? "En attente de validation" : "Déploiement lancé")}>Déployer main</Button>
      </>}
    >
      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-[12.5px] text-muted-foreground">
        {env.url && <span className="font-mono">{env.url.replace(/^https?:\/\//, "")}</span>}
        {live && <span>En ligne : <span className="font-mono">{shortSha(live.sha)}</span> · {ago(live.finished_at)}</span>}
        <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={env.auto_deploy} onChange={(e) => act("auto", () => cl("PATCH", `/environments/${env.id}`, { auto_deploy: e.target.checked }))} />Déployer à chaque fusion</label>
        <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={env.requires_approval} onChange={(e) => act("appr", () => cl("PATCH", `/environments/${env.id}`, { requires_approval: e.target.checked }))} />Validation requise</label>
        {env.status === "running" && <button className="underline" onClick={() => setShowRuntime((s) => !s)}>{showRuntime ? "Masquer le journal" : "Journal de l'application"}</button>}
      </div>
      {pending.some((d) => (d.destructive ?? []).length > 0) && (
        <Callout tone="danger" className="mb-3" title="Migration destructive en attente">Valider la version sauvegarde d'abord la base de {env.name}.</Callout>
      )}
      {target && target.kind === "kubernetes" && <Resources env={env} />}
      {showRuntime && <LogBox text={(runtime.data ?? []).join("\n")} className="mb-3 max-h-[260px]" />}
      <table className="w-full text-[12.5px]">
        <tbody>
          {env.deployments.map((d) => (
            <tr key={d.id} className="border-t border-border/50">
              <td className="py-2 pr-3"><Status value={d.status} /></td>
              <td className="pr-3"><Mono>{shortSha(d.sha)}</Mono>{versionOf(d) && <span className="ml-2 font-mono text-[11.5px] text-muted-foreground">v{versionOf(d)}</span>}</td>
              <td className="pr-3 text-muted-foreground">
                {[d.rollback_of ? "retour arrière" : null, (d.destructive ?? []).length ? "migration destructive" : null, d.backup_file ? "sauvegardé avant" : null].filter(Boolean).join(" · ")}
              </td>
              <td className="pr-3 text-muted-foreground">{ago(d.created_at)}</td>
              <td className="text-right">
                {d.status === "awaiting_approval" && <>
                  <Button size="sm" disabled={busy === `a${d.id}`} onClick={() => void approve(d)}>Valider</Button>
                  <Button size="sm" variant="ghost" onClick={() => act(`c${d.id}`, () => cl("POST", `/deployments/${d.id}/cancel`, {}))}>Annuler</Button>
                </>}
                {(d.status === "superseded" || (d.status === "live" && env.deployments.indexOf(d) > 0)) && <Button size="sm" variant="ghost" onClick={() => act(`r${d.id}`, () => cl("POST", `/deployments/${d.id}/rollback`, {}), "Retour arrière lancé")}>Revenir à cette version</Button>}
                <Button size="sm" variant="ghost" onClick={() => setLogOf(logOf === d.id ? null : d.id)}>{logOf === d.id ? "Masquer" : "Journal"}</Button>
              </td>
            </tr>
          ))}
          {!env.deployments.length && <tr><td className="py-2 text-muted-foreground">Aucun déploiement.</td></tr>}
        </tbody>
      </table>
      {logOf && dep.data && <LogBox text={dep.data.log ?? ""} className="mt-3" />}
      {app.status !== "ready" && <p className="mt-2 text-[12px] text-muted-foreground">L'application se prépare.</p>}
    </Panel>
    </>
  );
}

/** Les ressources sur Kubernetes : réplicas, CPU, mémoire. */
function Resources({ env }: { env: ClEnv }) {
  const { act, busy } = useAction();
  const cur = env.settings?.resources ?? {};
  const [replicas, setReplicas] = useState(String(cur.replicas ?? (env.kind === "production" ? 2 : 1)));
  const [cpu, setCpu] = useState(cur.cpu ?? "");
  const [memory, setMemory] = useState(cur.memory ?? "");
  const dirty = replicas !== String(cur.replicas ?? (env.kind === "production" ? 2 : 1)) || cpu !== (cur.cpu ?? "") || memory !== (cur.memory ?? "");
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px]">
      <span className="text-muted-foreground">Ressources</span>
      <label className="inline-flex items-center gap-1.5"><input className={`${field} h-8 w-16`} value={replicas} onChange={(e) => setReplicas(e.target.value.replace(/\D/g, ""))} aria-label="Réplicas" />réplicas</label>
      <input className={`${field} h-8 w-24`} value={cpu} onChange={(e) => setCpu(e.target.value)} placeholder="CPU 500m" aria-label="CPU" />
      <input className={`${field} h-8 w-28`} value={memory} onChange={(e) => setMemory(e.target.value)} placeholder="Mémoire 512Mi" aria-label="Mémoire" />
      {dirty && <Button size="sm" variant="outline" disabled={busy === "res"} onClick={() => act("res", () => cl("PATCH", `/environments/${env.id}`, { resources: { replicas: Number(replicas) || 1, cpu: cpu || null, memory: memory || null } }), "Ressources enregistrées : appliquées au prochain déploiement")}>Enregistrer</Button>}
    </div>
  );
}

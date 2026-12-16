import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, shortSha, useEnvs, useReleases, type Release } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { area, Empty, field, Mono, Panel, Status, useAction } from "../ui";

interface Draft { last: Release | null; sha: string; commits: Array<{ sha: string; author: string; date: string; subject: string }>; suggested: string }

export function ReleasesTab({ app, base }: TabProps) {
  const { act, busy } = useAction();
  const { data: releases } = useReleases(app.id);
  const { data: envs } = useEnvs(app.id);
  const draft = useQuery({ queryKey: ["cl", "release-draft", app.id], enabled: app.status === "ready", queryFn: () => cl<Draft>("GET", `/apps/${app.id}/releases/draft`) });
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const nothing = !!draft.data && !draft.data.commits.length && !!draft.data.last;
  const targets = (envs ?? []).filter((e) => e.kind !== "preview");
  const liveSha = (kind: string) => {
    const env = envs?.find((e) => e.kind === kind);
    return env?.deployments.find((d) => d.id === env.current_deployment_id)?.sha ?? null;
  };

  async function create() {
    const r = await act("create", () => cl("POST", `/apps/${app.id}/releases`, { version: version || undefined, notes: notes || undefined }), "Release créée");
    if (r) { setOpen(false); setVersion(""); setNotes(""); }
  }

  return (
    <PageShell>
      <PageHeader
        title="Releases"
        description="Une release fige main sous un numéro de version, avec ses notes pour les utilisateurs. On la déploie ensuite en staging puis en production."
        actions={!open && <Button size="sm" disabled={!draft.data || nothing} onClick={() => setOpen(true)}>Nouvelle release</Button>}
      />
      <div className="space-y-4">
        {open && draft.data && (
          <Panel title="Nouvelle release" actions={<Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button>}>
            <div className="grid gap-4 md:grid-cols-[200px_1fr]">
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Version</label>
                <input className={cn(field, "mt-1 font-mono")} value={version} placeholder={draft.data.suggested} onChange={(e) => setVersion(e.target.value)} />
                <p className="mt-1.5 text-[12px] text-muted-foreground">{draft.data.last ? <>Après {draft.data.last.version}. </> : "Première release. "}Proposée d'après les commits.</p>
              </div>
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Notes</label>
                <textarea className={cn(area, "mt-1")} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Laissez vide : l'agent produit les écrit à partir des changements." />
              </div>
            </div>
            <div className="mt-4">
              <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{draft.data.commits.length} changement{draft.data.commits.length > 1 ? "s" : ""} depuis {draft.data.last ? draft.data.last.version : "le début"}</div>
              <ul className="max-h-[220px] space-y-1 overflow-y-auto scrollbar-hide">
                {draft.data.commits.map((c) => (
                  <li key={c.sha} className="flex items-baseline gap-3 text-[12.5px]">
                    <Mono className="text-muted-foreground">{shortSha(c.sha)}</Mono>
                    <span className="min-w-0 flex-1 truncate">{c.subject}</span>
                    <span className="shrink-0 text-muted-foreground">{c.author}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-4 flex justify-end">
              <Button size="sm" disabled={busy === "create"} onClick={() => void create()}>{busy === "create" ? (notes ? "Création…" : "L'agent écrit les notes…") : `Créer v${version || draft.data.suggested}`}</Button>
            </div>
          </Panel>
        )}
        {nothing && !open && <p className="text-[12.5px] text-muted-foreground">Rien de nouveau sur main depuis {draft.data?.last?.version}.</p>}
        {!releases ? null : !releases.length ? (
          <Empty>Pas encore de release. Fusionnez quelques tâches, puis créez la première version.</Empty>
        ) : releases.map((r, i) => {
          const onStaging = liveSha("staging") === r.sha;
          const onProd = liveSha("production") === r.sha;
          return (
            <Panel key={r.id} title={
              <span className="flex items-center gap-3">
                <span className="font-mono text-[14px]">v{r.version}</span>
                {i === 0 && <span className="text-[12px] font-normal text-muted-foreground">dernière</span>}
                {onStaging && <Status value="live" label="staging" />}
                {onProd && <Status value="live" label="production" />}
              </span>
            } actions={
              <>
                <span className="text-[12px] text-muted-foreground"><Mono>{shortSha(r.sha)}</Mono> · {ago(r.created_at)}</span>
                {targets.map((e) => (
                  <Button key={e.id} size="sm" variant={e.kind === "production" ? "default" : "outline"} disabled={busy === `${r.id}-${e.id}` || liveSha(e.kind) === r.sha}
                    onClick={() => act(`${r.id}-${e.id}`, () => cl("POST", `/releases/${r.id}/deploy`, { environment_id: e.id }), e.requires_approval ? `Demande envoyée : ${e.name} attend une validation` : `Déploiement en ${e.name} lancé`)}>
                    Vers {e.name}
                  </Button>
                ))}
              </>
            }>
              {r.notes ? <div className="prose prose-sm max-w-none text-[13px] dark:prose-invert"><AgentMarkdown content={r.notes} /></div> : <p className="text-[12.5px] text-muted-foreground">Sans notes.</p>}
            </Panel>
          );
        })}
        {targets.some((e) => e.requires_approval) && <p className="text-[12px] text-muted-foreground">La production demande une validation : elle apparaît dans <Link className="underline" to={`${base}/deploy`}>Environnements</Link>.</p>}
      </div>
    </PageShell>
  );
}

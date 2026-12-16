import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { cl, downloadExport, useStatus, useTemplate, type Target } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { area, field, Mono, Panel, Status, useAction, useConfirm } from "../ui";

export function SettingsTab({ app, base, workspaceId }: TabProps) {
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const { data: status } = useStatus();
  const { data: tpl } = useTemplate(app.id);
  const [confirmNode, ask] = useConfirm();
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description ?? "");
  const { data: targets } = useQuery({ queryKey: ["cl", "targets", workspaceId], queryFn: () => cl<{ targets: Target[] }>("GET", `/targets?workspace_id=${workspaceId}`).then((r) => r.targets) });
  return (
    <PageShell>
      {confirmNode}
      <PageHeader title="Application" />
      <div className="max-w-2xl space-y-4">
        <Panel title="Identité">
          <div className="space-y-3">
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} />
            <textarea className={area} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            <div className="flex justify-end"><Button size="sm" disabled={busy === "id"} onClick={() => act("id", () => cl("PATCH", `/apps/${app.id}`, { name, description }), "Enregistré")}>Enregistrer</Button></div>
          </div>
        </Panel>
        <Panel title="Formule et cible">
          <div className="grid gap-3 sm:grid-cols-2">
            <select className={field} value={app.formula} onChange={(e) => act("f", () => cl("PATCH", `/apps/${app.id}`, { formula: e.target.value }))}>
              <option value="cloud">Cyber Cloud (géré par nous)</option>
              <option value="self_hosted">Chez le client</option>
            </select>
            <select className={field} value={app.target_id ?? ""} onChange={(e) => act("t", () => cl("PATCH", `/apps/${app.id}`, { target_id: e.target.value || null }))}>
              <option value="">Local (cette machine)</option>
              {(targets ?? []).map((t) => <option key={t.id} value={t.id}>{t.name} · {t.kind}</option>)}
            </select>
          </div>
          <p className="mt-2 text-[12.5px] text-muted-foreground">La cible reçoit les déploiements de staging et de production. <button className="underline" onClick={() => navigate(`${base}/targets`)}>Gérer les cibles</button></p>
        </Panel>
        <Panel title="Dépôt">
          <div className="space-y-1 text-[12.5px]">
            <div>Fournisseur : {app.git_provider === "gitea" ? "Gitea intégré" : "dépôt git local"}{app.git_web_url && <> · <a className="underline" href={app.git_web_url} target="_blank" rel="noreferrer">{app.git_web_url}</a></>}</div>
            <div>Branche principale : <span className="font-mono">{app.default_branch}</span> · template {app.template} v{app.template_version}</div>
            {status && !status.gitea.configured && <div className="text-muted-foreground">Gitea n'est pas branché sur ce backend (GITEA_URL, GITEA_TOKEN) : les dépôts restent locaux.</div>}
            {status?.gitea.configured && !status.gitea.reachable && <div className="text-red-600">Gitea injoignable : {status.gitea.error}</div>}
          </div>
        </Panel>
        {tpl && (
          <Panel title="Template" actions={tpl.upgradable
            ? <Button size="sm" disabled={busy === "up"} onClick={() => act("up", () => cl("POST", `/apps/${app.id}/template/upgrade`, {}), "Mise à jour confiée à l'agent DevOps")}>Passer à {tpl.latest}</Button>
            : <Status value="passed" label="à jour" />}>
            <div className="text-[12.5px]"><Mono>{tpl.template}</Mono> {tpl.current}{tpl.upgradable && <span className="text-muted-foreground"> · {tpl.latest} disponible</span>}</div>
            {tpl.upgradable && tpl.changes.length > 0 && (
              <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
                {tpl.changes.map((c) => (
                  <div key={c.version}>
                    <div className="text-[12.5px] font-medium">{c.version}{c.date && <span className="font-normal text-muted-foreground"> · {c.date}</span>}</div>
                    <div className="prose prose-sm mt-1 max-w-none text-[12.5px] dark:prose-invert"><AgentMarkdown content={c.notes} /></div>
                  </div>
                ))}
                <p className="text-[12px] text-muted-foreground">La mise à jour est une tâche : Cyberlogie pose le nouveau noyau, l'agent DevOps adapte le reste, la CI et la relecture passent, puis vous validez.</p>
              </div>
            )}
          </Panel>
        )}
        <Panel title="Exporter le code">
          <p className="text-[12.5px] text-muted-foreground">La branche {app.default_branch}, à reprendre ailleurs : une archive zip des fichiers, ou un bundle git avec tout l'historique.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" disabled={busy === "zip"} onClick={() => act("zip", () => downloadExport(app.id, app.slug, "zip"))}>Archive zip</Button>
            <Button size="sm" variant="outline" disabled={busy === "bundle"} onClick={() => act("bundle", () => downloadExport(app.id, app.slug, "bundle"))}>Bundle git</Button>
          </div>
        </Panel>
        <Panel title="Zone de danger">
          <p className="mb-3 text-[12.5px] text-muted-foreground">Supprime les environnements, le dépôt, les bases et les sauvegardes de cette application.</p>
          <Button variant="destructive" size="sm" disabled={busy === "del"} onClick={async () => {
            if (!await ask({ title: `Supprimer ${app.name} ?`, body: "Les environnements, le dépôt, les bases et les sauvegardes sont supprimés. C'est définitif.", confirm: "Supprimer", danger: true })) return;
            if (await act("del", () => cl("DELETE", `/apps/${app.id}`), "Application supprimée") !== undefined) navigate(base.replace(/\/[^/]+$/, ""));
          }}>Supprimer l'application</Button>
        </Panel>
      </div>
    </PageShell>
  );
}

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cl, useEnvs, type Domain } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Empty, field, Panel, Status, useAction } from "../ui";

export function DomainsTab({ app }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const deployable = (envs ?? []).filter((e) => e.kind !== "preview");
  const { act, busy } = useAction();
  const [host, setHost] = useState("");
  const [envId, setEnvId] = useState("");
  const { data: domains } = useQuery({ queryKey: ["cl", "domains", app.id], queryFn: () => cl<{ domains: Domain[] }>("GET", `/apps/${app.id}/domains`).then((r) => r.domains) });
  const envName = (id: string) => envs?.find((e) => e.id === id)?.name ?? "";
  return (
    <PageShell>
      <PageHeader title="Domaines" description="Un nom en .localhost est servi tout de suite en local. Un vrai domaine se vérifie par un enregistrement TXT, puis il suffit de redémarrer l'environnement." />
      <Panel className="mb-5">
        <div className="flex flex-wrap gap-2">
          <input className={`${field} max-w-sm`} value={host} onChange={(e) => setHost(e.target.value)} placeholder="app.client.com ou demo.localhost" />
          <select className={`${field} w-44`} value={envId || deployable[0]?.id || ""} onChange={(e) => setEnvId(e.target.value)}>
            {deployable.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <Button disabled={!host.trim() || busy === "add"} onClick={async () => { if (await act("add", () => cl("POST", `/apps/${app.id}/domains`, { hostname: host, environment_id: envId || deployable[0]?.id }))) setHost(""); }}>Ajouter</Button>
        </div>
      </Panel>
      {!domains?.length ? <Empty>Aucun domaine.</Empty> : (
        <div className="space-y-3">
          {domains.map((d) => (
            <Panel key={d.id} title={<span className="inline-flex items-center gap-2"><span className="font-mono">{d.hostname}</span><Status value={d.status} /><span className="font-normal text-muted-foreground">{envName(d.environment_id)}</span></span>}
              actions={<>
                {d.status !== "verified" && <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => act(d.id, () => cl("POST", `/domains/${d.id}/verify`, {}))}>Vérifier</Button>}
                <Button size="sm" variant="ghost" onClick={() => act(`x${d.id}`, () => cl("DELETE", `/domains/${d.id}`))}>Retirer</Button>
              </>}>
              {d.dns.local ? <p className="text-[12.5px]">Servi sur <a className="font-mono underline" href={d.dns.local} target="_blank" rel="noreferrer">{d.dns.local}</a></p> : (
                <div className="text-[12.5px]">
                  <p className="text-muted-foreground">Chez votre registraire, ajoutez :</p>
                  <div className="mt-2 grid grid-cols-[80px_1fr] gap-x-3 gap-y-1 font-mono text-[12px]"><span className="text-muted-foreground">TXT</span><span>{d.dns.txt.name}</span><span className="text-muted-foreground">valeur</span><span className="break-all">{d.dns.txt.value}</span></div>
                  {d.last_error && <p className="mt-2 text-red-600">{d.last_error}</p>}
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
    </PageShell>
  );
}

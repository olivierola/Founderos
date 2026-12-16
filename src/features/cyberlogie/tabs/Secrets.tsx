import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowsClockwiseIcon, DiceFiveIcon, LockSimpleIcon, PlusIcon, WarningIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ago, cl, type SecretsMatrix } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, field, Segmented, Stat, Toggle, useAction, useConfirm } from "../ui";

// Le coffre : chaque clé de cyber.yaml (et chaque variable posée) face à
// chaque environnement. Une case dit si la valeur est posée ici, héritée,
// générée par Cyberlogie, automatique ou manquante, et depuis quand.
// Les valeurs secrètes ne reviennent jamais du serveur.

type Row = SecretsMatrix["rows"][number];
type Cell = Row["cells"][string];
const KIND = { required: "Obligatoire", generated: "Générée", optional: "Optionnelle", custom: "Ajoutée" } as const;
const SYSTEM = new Set(["APP_URL"]);

function randomSecret(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function SecretsTab({ app, base }: TabProps) {
  const { data } = useQuery({ queryKey: ["cl", "secrets", app.id], queryFn: () => cl<SecretsMatrix>("GET", `/apps/${app.id}/secrets`) });
  const [filter, setFilter] = useState<"all" | "missing" | "secret">("all");
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => (data?.rows ?? []).filter((r) =>
    filter === "all" ? true : filter === "secret" ? r.secret : Object.values(r.cells).some((c) => c.state === "missing") && r.kind === "required",
  ), [data, filter]);

  return (
    <PageShell>
      <PageHeader
        title="Secrets"
        description="Chiffrés au repos, jamais montrés aux agents ni relus ici. Chaque case : une clé dans un environnement. Effet au prochain démarrage ou déploiement."
        actions={<Button size="sm" onClick={() => setAdding(true)}><PlusIcon className="h-3.5 w-3.5" />Ajouter</Button>}
      />
      {!data ? null : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Variables posées" value={data.stats.total} hint={`${data.rows.length} clés connues`} />
            <Stat label="Manquantes en production" value={<span className={data.stats.missing_production ? "text-[#dc3c3d]" : undefined}>{data.stats.missing_production}</span>} hint={data.stats.missing_production ? "à poser avant de publier" : "rien ne manque"} />
            <Stat label="Secrets de plus de 90 jours" value={data.stats.stale} hint="à renouveler" />
            <Stat label="Fuites dans le code" value={<span className={data.stats.leaks ? "text-[#dc3c3d]" : undefined}>{data.stats.leaks}</span>} hint={data.last_scan ? `analyse ${ago(data.last_scan)}` : "pas encore analysé"} />
          </div>

          {data.leaks.length > 0 && (
            <Callout tone="danger" title="Des secrets sont écrits dans le code">
              {data.leaks.map((l, i) => <div key={i}>{l.title}{l.file && <span className="font-mono"> · {l.file}</span>}</div>)}
              <div className="mt-1">Révoquez-les chez le fournisseur, posez la nouvelle valeur ici, et <Link to={`${base}/security`} className="underline">confiez le retrait à un agent</Link>.</div>
            </Callout>
          )}

          <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
            <div className="flex items-center gap-3 border-b border-border/60 px-4 py-2.5">
              <span className="text-[13px] font-medium">Le coffre</span>
              <div className="ml-auto"><Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: "Toutes" }, { value: "missing", label: "Manquantes" }, { value: "secret", label: "Secrètes" }]} /></div>
            </div>
            <div className="overflow-x-auto scrollbar-hide">
              <table className="w-full min-w-[760px] text-[12.5px]">
                <thead>
                  <tr className="text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2 font-normal">Clé</th>
                    <th className="w-[150px] px-2 py-2 font-normal">Tous</th>
                    {data.envs.map((e) => <th key={e.id} className="w-[150px] px-2 py-2 font-normal">{e.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-t border-border/50 align-top">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[12.5px] font-medium">{r.key}</span>
                          {r.secret && <LockSimpleIcon className="h-3 w-3 text-muted-foreground" aria-label="secrète" />}
                          <span className={cn("rounded-full px-1.5 py-px text-[10.5px]", r.kind === "required" ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground")}>{KIND[r.kind]}</span>
                        </div>
                        {r.about && <div className="mt-0.5 max-w-[46ch] text-[12px] text-muted-foreground">{r.about}</div>}
                      </td>
                      <td className="px-2 py-2.5">
                        <CellButton app={app.id} row={r} envId={null} envName="tous les environnements"
                          cell={r.global ? { state: "env", var_id: r.global.var_id, updated_at: r.global.updated_at, age_days: r.global.age_days, by: null } : { state: r.auto ? "auto" : "missing", var_id: null, updated_at: null, age_days: null, by: null }}
                          globalCol />
                      </td>
                      {data.envs.map((e) => (
                        <td key={e.id} className="px-2 py-2.5"><CellButton app={app.id} row={r} envId={e.id} envName={e.name} cell={r.cells[e.id]!} /></td>
                      ))}
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={2 + data.envs.length} className="px-4 py-8 text-center text-muted-foreground">Rien ici.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border/60 px-4 py-2.5 text-[11.5px] text-muted-foreground">
              <Legend dot="bg-foreground/70" label="Posée ici" /><Legend dot="bg-foreground/25" label="Héritée de « Tous »" /><Legend dot="bg-[#257de0]" label="Générée par Cyberlogie" /><Legend dot="bg-muted-foreground/30" label="Automatique" /><Legend dot="bg-[#dc3c3d]" label="Manquante" />
            </div>
          </div>
        </div>
      )}
      <AddDialog open={adding} onClose={() => setAdding(false)} appId={app.id} envs={data?.envs ?? []} />
    </PageShell>
  );
}

function Legend({ dot, label }: { dot: string; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><span className={cn("h-1.5 w-1.5 rounded-full", dot)} />{label}</span>;
}

function CellButton({ app, row, envId, envName, cell, globalCol }: { app: string; row: Row; envId: string | null; envName: string; cell: Cell; globalCol?: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState(row.secret);
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  const editable = !SYSTEM.has(row.key);
  const optionalMissing = cell.state === "missing" && row.kind !== "required";
  const stale = row.secret && (cell.age_days ?? 0) > 90;

  const chip = (() => {
    switch (cell.state) {
      case "env": return <><span className="h-1.5 w-1.5 rounded-full bg-foreground/70" />{row.secret ? "••••••" : "Posée"}<span className={cn("text-muted-foreground", stale && "text-amber-700 dark:text-amber-400")}>{cell.updated_at ? ago(cell.updated_at) : ""}</span></>;
      case "generated": return <><span className="h-1.5 w-1.5 rounded-full bg-[#257de0]" />Générée<span className={cn("text-muted-foreground", stale && "text-amber-700 dark:text-amber-400")}>{cell.updated_at ? ago(cell.updated_at) : ""}</span></>;
      case "global": return <><span className="h-1.5 w-1.5 rounded-full bg-foreground/25" /><span className="text-muted-foreground">Héritée</span></>;
      case "auto": return <><span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" /><span className="text-muted-foreground">Automatique</span></>;
      default: return optionalMissing ? <span className="text-muted-foreground/60">–</span> : <><WarningIcon weight="fill" className="h-3 w-3 text-[#dc3c3d]" /><span className="text-red-700 dark:text-red-400">Manquante</span></>;
    }
  })();

  async function save() {
    if (await act("set", () => cl("PUT", `/apps/${app}/vars`, { key: row.key, value, environment_id: envId, is_secret: secret }), `${row.key} enregistrée`) !== undefined) { setValue(""); setOpen(false); }
  }
  async function rotate() {
    if (!envId) return;
    if (!(await ask({ title: `Renouveler ${row.key} en ${envName} ?`, body: row.key === "BETTER_AUTH_SECRET" ? "Toutes les sessions seront fermées au prochain démarrage." : "La nouvelle valeur s'applique au prochain démarrage ou déploiement.", confirm: "Renouveler", danger: row.key === "BETTER_AUTH_SECRET" }))) return;
    if (await act("rotate", () => cl("POST", `/apps/${app}/secrets/rotate`, { key: row.key, environment_id: envId }), `${row.key} renouvelée`) !== undefined) setOpen(false);
  }
  async function remove() {
    if (!cell.var_id) return;
    if (!(await ask({ title: `Supprimer ${row.key} (${envName}) ?`, body: row.kind === "required" ? "Elle est obligatoire : l'application ne démarrera plus sans elle." : undefined, confirm: "Supprimer", danger: true }))) return;
    if (await act("del", () => cl("DELETE", `/apps/${app}/vars/${cell.var_id}`), "Supprimée") !== undefined) setOpen(false);
  }

  return (
    <>
      {dialog}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button disabled={!editable && cell.state === "auto"} className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] transition-colors hover:bg-accent disabled:hover:bg-transparent">{chip}</button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[320px] p-3">
          <div className="font-mono text-[12.5px] font-medium">{row.key}</div>
          <div className="text-[12px] text-muted-foreground">{globalCol ? "Pour tous les environnements" : `En ${envName}`}{cell.updated_at ? ` · posée ${ago(cell.updated_at)}${cell.by ? ` par ${cell.by}` : ""}` : ""}</div>
          {!editable ? (
            <p className="mt-2 text-[12.5px] text-muted-foreground">Posée par Cyberlogie selon l'environnement.</p>
          ) : (
            <>
              <div className="mt-3 flex gap-1.5">
                <input autoFocus type={secret ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && value) void save(); }}
                  placeholder={cell.state === "env" || cell.state === "generated" ? "Nouvelle valeur" : "Valeur"} className={cn(field, "font-mono")} />
                <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" title="Générer une valeur aléatoire" onClick={() => { setValue(randomSecret()); setSecret(true); }}><DiceFiveIcon className="h-4 w-4" /></Button>
              </div>
              <label className="mt-2 flex items-center gap-2 text-[12.5px]"><Toggle checked={secret} onChange={setSecret} label="Secrète" />Secrète</label>
              <div className="mt-3 flex items-center gap-2">
                {cell.state === "generated" && envId && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void rotate()}><ArrowsClockwiseIcon className="h-3.5 w-3.5" />Renouveler</Button>}
                {cell.var_id && (cell.state === "env" || cell.state === "generated") && <button className="text-[12px] text-muted-foreground underline-offset-2 hover:text-red-600 hover:underline" onClick={() => void remove()}>Supprimer</button>}
                <Button size="sm" className="ml-auto" disabled={!value || !!busy} onClick={() => void save()}>Enregistrer</Button>
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

function AddDialog({ open, onClose, appId, envs }: { open: boolean; onClose: () => void; appId: string; envs: SecretsMatrix["envs"] }) {
  const { act, busy } = useAction();
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [envId, setEnvId] = useState("");
  const [secret, setSecret] = useState(true);
  async function save() {
    if (await act("add", () => cl("PUT", `/apps/${appId}/vars`, { key, value, environment_id: envId || null, is_secret: secret }), `${key} enregistrée`) !== undefined) {
      setKey(""); setValue(""); onClose();
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Ajouter une variable</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <label className="block"><span className="mb-1 block text-[12.5px] font-medium">Nom</span><input className={cn(field, "font-mono")} value={key} onChange={(e) => setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} placeholder="STRIPE_SECRET_KEY" autoFocus /></label>
          <label className="block"><span className="mb-1 block text-[12.5px] font-medium">Valeur</span>
            <div className="flex gap-1.5">
              <input className={cn(field, "font-mono")} type={secret ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} />
              <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" title="Générer" onClick={() => setValue(randomSecret())}><DiceFiveIcon className="h-4 w-4" /></Button>
            </div>
          </label>
          <label className="block"><span className="mb-1 block text-[12.5px] font-medium">Portée</span>
            <select className={field} value={envId} onChange={(e) => setEnvId(e.target.value)}>
              <option value="">Tous les environnements</option>
              {envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[12.5px]"><Toggle checked={secret} onChange={setSecret} label="Secrète" />Secrète : jamais relue ni montrée</label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button disabled={!/^[A-Z][A-Z0-9_]*$/.test(key) || busy === "add"} onClick={() => void save()}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

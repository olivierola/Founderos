import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowsClockwiseIcon, CircleNotchIcon, MagicWandIcon, PlusIcon, SealCheckIcon, TrashIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AgentFace, area, Empty, field, Panel, Toggle, useConfirm } from "@/features/cyberlogie/ui";
import { assetSrc, DropVeil, ImageDialog, useAttachments } from "@/features/suite/attachments";
import { cn } from "@/lib/utils";
import {
  cb, cbBase, DISCIPLINE_ORDER, ROLE_LABEL, uploadCbAsset, useCatalog, useCbAction, useCbAgents, useCbAssets, useCbStatus, useProject,
  type Autopilot, type Brand, type CbAsset, type Discipline, type Role,
} from "../api";
import type { TabProps } from "../CyberbuildPage";

// La marque (charte, références) et l'équipe (agents, pilote automatique,
// réglages) d'un projet de Cyberbuild.

export function BrandTab({ project, workspaceId }: TabProps) {
  const { data } = useProject(project.id);
  const { act, busy } = useCbAction();
  const [brand, setBrand] = useState<Brand>(project.brand ?? {});
  useEffect(() => { if (data) setBrand(data.project.brand ?? {}); }, [data]);
  const logo = useAttachments((f) => uploadCbAsset(workspaceId, project.id, { ...f, kind: "logo" }), 1);
  useEffect(() => {
    const a = logo.items.find((i) => i.asset)?.asset;
    if (a) { setBrand((b) => ({ ...b, logo_asset_id: a.id })); logo.clear(); }
  }, [logo.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = brand.colors ?? [];
  const setColor = (i: number, patch: Partial<{ name: string; hex: string }>) => setBrand({ ...brand, colors: colors.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const logoAsset = data?.logo && data.logo.id === brand.logo_asset_id ? data.logo : null;
  return (
    <PageShell>
      <PageHeader title="Charte" description="Ce que chaque œuvre respecte. La direction artistique peut aussi la régler depuis la discussion."
        actions={<Button disabled={!!busy} onClick={() => void act("save", () => cb("PUT", `/projects/${project.id}/brand`, brand), "Charte enregistrée")}>Enregistrer</Button>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Couleurs" actions={<Button size="sm" variant="ghost" onClick={() => setBrand({ ...brand, colors: [...colors, { name: "", hex: "#222222" }] })} disabled={colors.length >= 12}><PlusIcon className="h-3.5 w-3.5" />Ajouter</Button>}>
          {!colors.length && <p className="text-[12.5px] text-muted-foreground">Aucune couleur : les agents en proposeront une à partir de vos références.</p>}
          <div className="space-y-2">
            {colors.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : "#222222"} onChange={(e) => setColor(i, { hex: e.target.value })} className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1" aria-label="Couleur" />
                <input className={cn(field, "w-28 font-mono")} value={c.hex} onChange={(e) => setColor(i, { hex: e.target.value })} />
                <input className={field} value={c.name} onChange={(e) => setColor(i, { name: e.target.value })} placeholder="Rôle : primaire, fond, accent…" />
                <button onClick={() => setBrand({ ...brand, colors: colors.filter((_, j) => j !== i) })} aria-label="Retirer" className="text-muted-foreground hover:text-foreground"><XIcon className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
          {colors.length > 0 && <div className="mt-4 flex h-10 overflow-hidden rounded-lg border border-border">{colors.map((c, i) => <div key={i} className="flex-1" style={{ background: c.hex }} title={c.name} />)}</div>}
        </Panel>
        <Panel title="Typographies">
          <div className="grid gap-3">
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Titres</span><input className={field} value={brand.fonts?.heading ?? ""} onChange={(e) => setBrand({ ...brand, fonts: { ...brand.fonts, heading: e.target.value } })} placeholder="Fraunces, DM Serif Display, Inter…" /></label>
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Texte</span><input className={field} value={brand.fonts?.body ?? ""} onChange={(e) => setBrand({ ...brand, fonts: { ...brand.fonts, body: e.target.value } })} placeholder="Inter, Source Sans 3…" /></label>
            <p className="text-[12px] text-muted-foreground">Des polices Google : les agents les importent dans les œuvres.</p>
          </div>
        </Panel>
        <Panel title="Logo">
          <div {...logo.dropProps} className="relative flex items-center gap-4">
            <DropVeil show={logo.dragging} />
            {logo.input}
            <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-[#f4f3f1] p-2">
              {logoAsset ? <img src={assetSrc(cbBase(), logoAsset)} alt="Logo" className="max-h-full max-w-full object-contain" /> : logo.busy ? <CircleNotchIcon className="h-5 w-5 animate-spin text-muted-foreground" /> : <span className="text-[11.5px] text-muted-foreground">Aucun</span>}
            </div>
            <div className="space-y-2">
              <Button size="sm" variant="outline" onClick={logo.pick}><UploadSimpleIcon className="h-4 w-4" />{logoAsset ? "Remplacer" : "Déposer un logo"}</Button>
              {brand.logo_asset_id && <button onClick={() => setBrand({ ...brand, logo_asset_id: null })} className="block text-[12.5px] text-muted-foreground hover:text-foreground">Retirer</button>}
              <p className="text-[12px] text-muted-foreground">SVG de préférence : les agents l'insèrent tel quel.</p>
            </div>
          </div>
        </Panel>
        <Panel title="Ton et règles">
          <div className="grid gap-3">
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Ton</span><input className={field} value={brand.tone ?? ""} onChange={(e) => setBrand({ ...brand, tone: e.target.value })} placeholder="Chaleureux, direct, un brin d'humour" /></label>
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Règles</span><textarea className={area} rows={4} value={brand.rules ?? ""} onChange={(e) => setBrand({ ...brand, rules: e.target.value })} placeholder="Jamais de dégradé, le logo toujours en haut à gauche, marges de 8 %…" /></label>
          </div>
        </Panel>
      </div>
    </PageShell>
  );
}

export function ReferencesTab({ project, workspaceId }: TabProps) {
  const { data: refs } = useCbAssets(project.id);
  const { data: status } = useCbStatus();
  const { act, busy } = useCbAction();
  const [dialog, ask] = useConfirm();
  const [open, setOpen] = useState<CbAsset | null>(null);
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState("1:1");
  const files = useAttachments((f) => uploadCbAsset(workspaceId, project.id, f), 16);
  useEffect(() => { if (files.items.length && !files.busy) { void act("refresh", async () => undefined); files.clear(); } }, [files.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = refs ?? [];
  return (
    <PageShell>
      {dialog}
      <PageHeader title="Références" description="Les images d'inspiration du projet. La vision les décrit (style, palette, composition) pour les agents."
        actions={<Button onClick={files.pick}><UploadSimpleIcon className="h-4 w-4" />Ajouter des images</Button>} />
      {files.input}
      {status && !status.images && (
        <p className="mb-5 text-[12.5px] text-muted-foreground">Génération d'images indisponible{status.images_reason ? ` : ${status.images_reason}` : ""}. Les agents illustrent en vectoriel.</p>
      )}
      {status?.images && (
        <Panel className="mb-5" title="Générer une image">
          <div className="flex flex-wrap gap-2">
            <input className={cn(field, "min-w-[260px] flex-1")} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Une matière, une ambiance, une photo produit… sans texte dans l'image" />
            <select className={cn(field, "w-28")} value={ratio} onChange={(e) => setRatio(e.target.value)}>{["1:1", "16:9", "9:16", "4:3"].map((r) => <option key={r}>{r}</option>)}</select>
            <Button disabled={!prompt.trim() || !!busy} onClick={async () => { if (await act("gen", () => cb("POST", `/projects/${project.id}/generate`, { prompt, ratio }), "Image générée")) setPrompt(""); }}>
              {busy === "gen" ? <CircleNotchIcon className="h-4 w-4 animate-spin" /> : <MagicWandIcon className="h-4 w-4" />}Générer
            </Button>
          </div>
        </Panel>
      )}
      <div {...files.dropProps} className="relative min-h-[200px] rounded-xl">
        <DropVeil show={files.dragging} />
        {!list.length && !files.items.length ? <Empty>Déposez ici des images : moodboard, croquis, captures, photos produit, concurrents.</Empty> : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
            {files.items.filter((i) => i.status === "uploading").map((i) => (
              <div key={i.key} className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted"><img src={i.preview} alt="" className="h-full w-full object-cover opacity-50" /><CircleNotchIcon className="absolute inset-0 m-auto h-5 w-5 animate-spin" /></div>
            ))}
            {list.map((a) => (
              <div key={a.id} className="group">
                <button onClick={() => setOpen(a)} className="relative block aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-[#f4f3f1]">
                  <img src={assetSrc(cbBase(), a)} alt={a.name} loading="lazy" className="h-full w-full object-contain" />
                  {a.kind !== "reference" && <span className="absolute left-2 top-2 rounded-full bg-background/90 px-2 py-0.5 text-[11px]">{a.kind === "logo" ? "Logo" : a.kind === "generated" ? "Générée" : a.kind}</span>}
                </button>
                <div className="mt-1.5 flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{a.name}</div>
                    <div className="line-clamp-2 text-[11.5px] text-muted-foreground">{a.status === "analyzing" ? "Analyse en cours…" : a.description ?? ""}</div>
                  </div>
                  <button title="Supprimer" className="text-muted-foreground opacity-0 hover:text-red-700 group-hover:opacity-100"
                    onClick={async () => { if (await ask({ title: `Supprimer « ${a.name} » ?`, confirm: "Supprimer", danger: true })) void act("del", () => cb("DELETE", `/assets/${a.id}`), "Image supprimée"); }}><TrashIcon className="h-4 w-4" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <ImageDialog asset={open} base={cbBase()} onClose={() => setOpen(null)} actions={open && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("an", () => cb("POST", `/assets/${open.id}/analyze`, {}), "Nouvelle analyse lancée")}><ArrowsClockwiseIcon className="h-3.5 w-3.5" />Réanalyser</Button>
          {open.kind !== "logo" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("logo", () => cb("PATCH", `/assets/${open.id}`, { kind: "logo" }), "Marquée comme logo")}><SealCheckIcon className="h-3.5 w-3.5" />C'est le logo</Button>}
        </div>
      )} />
    </PageShell>
  );
}

export function TeamTab({ project, workspaceId }: TabProps) {
  const { data } = useProject(project.id);
  const { data: agents } = useCbAgents(workspaceId);
  const { data: catalog } = useCatalog();
  const { act, busy } = useCbAction();
  const [team, setTeam] = useState<Array<{ agent_id: string; role: Role }>>([]);
  useEffect(() => { if (data) setTeam(data.team.map((m) => ({ agent_id: m.agent_id, role: m.role }))); }, [data]);
  const roles = catalog?.roles ?? (Object.keys(ROLE_LABEL) as Role[]);
  return (
    <PageShell>
      <PageHeader title="Agents" description="Les agents de Cyberpo affectés au projet. La direction artistique répartit, le critique juge chaque œuvre."
        actions={<Button disabled={!!busy} onClick={() => void act("save", () => cb("PUT", `/projects/${project.id}/team`, { agents: team }), "Équipe enregistrée")}>Enregistrer</Button>} />
      <Panel>
        <div className="space-y-2">
          {team.map((m, i) => {
            const agent = agents?.find((a) => a.id === m.agent_id);
            return (
              <div key={i} className="flex items-center gap-2">
                <AgentFace agent={agent ?? null} className="h-8 w-8" />
                <select className={field} value={m.agent_id} onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, agent_id: e.target.value } : x)))}>
                  {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <select className={cn(field, "w-56")} value={m.role} onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, role: e.target.value as Role } : x)))}>
                  {roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <Button variant="ghost" size="icon" onClick={() => setTeam(team.filter((_, j) => j !== i))} aria-label="Retirer"><XIcon className="h-4 w-4" /></Button>
              </div>
            );
          })}
          {!team.length && <p className="text-[12.5px] text-muted-foreground">Personne : la direction artistique travaillera seule.</p>}
        </div>
        {!!agents?.length && <Button className="mt-3" variant="ghost" size="sm" onClick={() => setTeam([...team, { agent_id: agents[0]!.id, role: team.some((m) => m.role === "director") ? "designer" : "director" }])}><PlusIcon className="h-3.5 w-3.5" />Ajouter un agent</Button>}
      </Panel>
    </PageShell>
  );
}

const PILOT: Array<{ key: keyof Autopilot; label: string; hint: string }> = [
  { key: "critique", label: "Critique de chaque œuvre", hint: "Le critique regarde le rendu (vision) et note sur 10 avant que l'œuvre vous parvienne." },
  { key: "revise_on_critique", label: "Reprise automatique", hint: "Sous la note minimale ou avec des changements demandés, l'agent reprend son œuvre avec la critique." },
  { key: "self_check", label: "Vérification par l'agent", hint: "L'agent regarde lui-même son rendu avant de rendre la main." },
];

export function AutopilotTab({ project }: TabProps) {
  const { data } = useProject(project.id);
  const { act, busy } = useCbAction();
  const [pilot, setPilot] = useState<Autopilot | null>(null);
  useEffect(() => { if (data) setPilot(data.autopilot); }, [data]);
  if (!pilot) return null;
  const save = (next: Autopilot) => { setPilot(next); void act("save", () => cb("PUT", `/projects/${project.id}/autopilot`, next)); };
  return (
    <PageShell>
      <PageHeader title="Pilote automatique" description="Ce que l'équipe fait sans vous demander. La validation finale reste toujours la vôtre." />
      <Panel flush>
        <div className="divide-y divide-border/60">
          {PILOT.map((p) => (
            <div key={p.key} className="flex items-start gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1"><div className="text-[13.5px] font-medium">{p.label}</div><div className="text-[12.5px] text-muted-foreground">{p.hint}</div></div>
              <Toggle checked={!!pilot[p.key]} disabled={!!busy} onChange={(v) => save({ ...pilot, [p.key]: v })} label={p.label} />
            </div>
          ))}
          <div className="flex items-center gap-4 px-4 py-3.5">
            <div className="min-w-0 flex-1"><div className="text-[13.5px] font-medium">Note minimale</div><div className="text-[12.5px] text-muted-foreground">En dessous, l'œuvre est reprise (si la reprise automatique est active).</div></div>
            <select className={cn(field, "w-24")} value={pilot.min_score} onChange={(e) => save({ ...pilot, min_score: Number(e.target.value) })}>{[5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n}/10</option>)}</select>
          </div>
          <div className="flex items-center gap-4 px-4 py-3.5">
            <div className="min-w-0 flex-1"><div className="text-[13.5px] font-medium">Reprises au plus</div><div className="text-[12.5px] text-muted-foreground">Par travail, avant de vous montrer l'œuvre telle quelle.</div></div>
            <select className={cn(field, "w-24")} value={pilot.max_revisions} onChange={(e) => save({ ...pilot, max_revisions: Number(e.target.value) })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </div>
        </div>
      </Panel>
    </PageShell>
  );
}

export function SettingsTab({ project, root }: TabProps & { root?: string }) {
  const navigate = useNavigate();
  const { data: catalog } = useCatalog();
  const { act, busy } = useCbAction();
  const [dialog, ask] = useConfirm();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [discipline, setDiscipline] = useState<Discipline>(project.discipline);
  return (
    <PageShell>
      {dialog}
      <PageHeader title="Projet" description="Nom, description, discipline." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Le projet" actions={<Button size="sm" disabled={!!busy} onClick={() => void act("save", () => cb("PATCH", `/projects/${project.id}`, { name, description, discipline }), "Enregistré")}>Enregistrer</Button>}>
          <div className="grid gap-3">
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Nom</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Description</span><textarea className={area} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
            <label className="space-y-1.5">
              <span className="text-[12.5px] text-muted-foreground">Discipline</span>
              <select className={field} value={discipline} onChange={(e) => setDiscipline(e.target.value as Discipline)}>
                {DISCIPLINE_ORDER.map((d) => <option key={d} value={d}>{catalog?.disciplines[d]?.label ?? d}</option>)}
              </select>
            </label>
          </div>
        </Panel>
        <Panel title="Supprimer le projet">
          <p className="text-[12.5px] text-muted-foreground">Les œuvres, leurs versions, les travaux et les images du projet sont supprimés. Les agents restent dans Cyberpo.</p>
          <Button className="mt-3" variant="destructive" disabled={!!busy}
            onClick={async () => { if (await ask({ title: `Supprimer « ${project.name} » ?`, body: "Rien ne pourra être récupéré.", confirm: "Supprimer", danger: true })) { const r = await act("del", () => cb("DELETE", `/projects/${project.id}`), "Projet supprimé"); if (r !== undefined && root) navigate(root); } }}>
            <TrashIcon className="h-4 w-4" />Supprimer
          </Button>
        </Panel>
      </div>
    </PageShell>
  );
}

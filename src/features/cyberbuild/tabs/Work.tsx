import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArchiveIcon, ArrowCounterClockwiseIcon, ArrowsClockwiseIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AgentFace, area, Empty, field, Panel, Segmented, Stat, useConfirm } from "@/features/cyberlogie/ui";
import { cn } from "@/lib/utils";
import {
  ago, ARTIFACT_LABEL, cb, FORMAT_LABEL, JOB_LABEL, ROLE_LABEL, sizeLabel, useArtifacts, useCatalog, useCbAction, useJob, useJobs, useMissions, useProject,
  type Artifact, type Format, type JobStatus, type Role,
} from "../api";
import { ArtifactView } from "../render/ArtifactView";
import { agentOfJob, JobCard, MissionCard, Score } from "../studio/JobCard";
import type { TabProps } from "../CyberbuildPage";

// Les pages de travail d'un projet : la vue d'ensemble, les travaux (en
// colonnes, et le détail d'un travail), la galerie des œuvres.

function Thumb({ a, assets, className }: { a: Artifact; assets: Record<string, string>; className?: string }) {
  return (
    <div className={cn("relative aspect-[16/10] overflow-hidden rounded-lg border border-border/70 bg-muted", className)}>
      <ArtifactView artifact={a} content={a.content} assets={assets} thumb className="pointer-events-none" />
    </div>
  );
}

export function OverviewTab({ project, base }: TabProps) {
  const { data: art } = useArtifacts(project.id);
  const { data: jobs } = useJobs(project.id);
  const { data: missions } = useMissions(project.id);
  const { data: pd } = useProject(project.id);
  const { data: catalog } = useCatalog();
  const team = pd?.team ?? [];
  const artifacts = art?.artifacts ?? [];
  const assets = art?.assets ?? {};
  const list = jobs ?? [];
  const review = list.filter((j) => j.status === "review");
  const scores = list.map((j) => j.critique?.score).filter((s): s is number => typeof s === "number");
  const cost = list.reduce((n, j) => n + Number(j.cost_usd || 0), 0);
  const open = (missions ?? []).filter((m) => m.status === "running" || m.status === "blocked" || m.status === "review");
  return (
    <PageShell>
      <PageHeader title="Vue d'ensemble" description={`${catalog?.disciplines[project.discipline]?.label ?? ""}${project.description ? ` · ${project.description}` : ""}`}
        actions={<Link to={`${base}/studio`}><Button>Ouvrir le Studio</Button></Link>} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Œuvres" value={artifacts.length} hint={`${artifacts.filter((a) => a.status === "approved").length} validée(s)`} />
        <Stat label="À valider" value={review.length} hint={review.length ? "dans le Studio ou ci-dessous" : "rien en attente"} />
        <Stat label="Critique moyenne" value={scores.length ? `${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}/10` : "–"} hint={`${scores.length} critique(s)`} />
        <Stat label="Coût des agents" value={`${cost.toFixed(2)} $`} hint={`${list.length} travail(aux)`} />
      </div>
      {open.length > 0 && (
        <div className="mt-6">
          <div className="pb-2 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Missions en cours</div>
          <div className="grid gap-3 lg:grid-cols-2">{open.map((m) => <MissionCard key={m.id} mission={m} team={team} artifacts={artifacts} assets={assets} onOpen={() => {}} />)}</div>
        </div>
      )}
      {review.length > 0 && (
        <div className="mt-6">
          <div className="pb-2 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">À valider</div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {review.map((j) => <JobCard key={j.id} job={j} team={team} artifacts={artifacts} assets={assets} onOpen={() => {}} />)}
          </div>
        </div>
      )}
      <div className="mt-6">
        <div className="pb-2 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Dernières œuvres</div>
        {!artifacts.length ? <Empty action={<Link to={`${base}/studio`} className="text-[13px] underline">Ouvrir le Studio</Link>}>Pas encore d'œuvre : décrivez ce qu'il faut créer dans le Studio.</Empty> : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            {[...artifacts].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 10).map((a) => (
              <Link key={a.id} to={`${base}/studio/${a.id}`} className="group block">
                <Thumb a={a} assets={assets} className="transition-colors group-hover:border-foreground/30" />
                <div className="mt-1.5 truncate text-[12.5px]">{a.name}</div>
                <div className="text-[11.5px] text-muted-foreground">{ARTIFACT_LABEL[a.status]} · v{a.version}</div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

const COLUMNS: Array<{ label: string; statuses: JobStatus[] }> = [
  { label: "À lancer", statuses: ["draft"] },
  { label: "En cours", statuses: ["queued", "running"] },
  { label: "À valider", statuses: ["review", "failed"] },
  { label: "Terminés", statuses: ["approved", "rejected", "cancelled"] },
];

export function JobsTab({ project, base, sub }: TabProps) {
  const { data: jobs } = useJobs(project.id);
  const { data: art } = useArtifacts(project.id);
  const { data: pd } = useProject(project.id);
  const [creating, setCreating] = useState(false);
  if (sub) return <JobDetail jobId={sub} base={base} projectId={project.id} />;
  const team = pd?.team ?? [];
  const artifacts = art?.artifacts ?? [];
  return (
    <PageShell>
      <PageHeader title="Travaux" description="Chaque travail : un agent, une œuvre, une critique, puis votre validation."
        actions={!creating && <Button onClick={() => setCreating(true)}><PlusIcon className="h-4 w-4" />Nouveau travail</Button>} />
      {creating && <NewJob projectId={project.id} discipline={project.discipline} artifacts={artifacts} onDone={() => setCreating(false)} />}
      {!jobs?.length ? <Empty>Aucun travail. Créez-en un, ou demandez dans le Studio ce qu'il faut créer.</Empty> : (
        <div className="grid gap-3 lg:grid-cols-4">
          {COLUMNS.map((c) => {
            const list = jobs.filter((j) => c.statuses.includes(j.status));
            return (
              <div key={c.label} className="rounded-xl bg-muted/40 p-2">
                <div className="px-2 pb-2 pt-1 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{c.label} · {list.length}</div>
                <div className="space-y-2">
                  {list.slice(0, 40).map((j) => {
                    const a = artifacts.find((x) => x.id === (j.outputs?.[0]?.artifact_id ?? j.artifact_id));
                    return (
                      <Link key={j.id} to={`${base}/jobs/${j.id}`} className="block rounded-lg border border-border/70 bg-card p-2.5 transition-colors hover:border-foreground/20">
                        {a?.content && <Thumb a={a} assets={art?.assets ?? {}} className="mb-2" />}
                        <div className="text-[13px] font-medium leading-snug">{j.title}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                          <AgentFace agent={agentOfJob(j, team)} className="h-5 w-5" />
                          <span>{JOB_LABEL[j.status]}</span>
                          {j.attempts > 1 && <span><ArrowsClockwiseIcon className="mr-0.5 inline h-3 w-3" />{j.attempts}</span>}
                          {j.critique && <Score value={j.critique.score} className="ml-auto" />}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PageShell>
  );
}

function NewJob({ projectId, discipline, artifacts, onDone }: { projectId: string; discipline: string; artifacts: Artifact[]; onDone: () => void }) {
  const { data: catalog } = useCatalog();
  const { act, busy } = useCbAction();
  const disc = catalog?.disciplines[discipline as keyof NonNullable<typeof catalog>["disciplines"]];
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [role, setRole] = useState<Role>((disc?.roles.find((r) => r !== "director" && r !== "critic") ?? "designer") as Role);
  const [target, setTarget] = useState<string>("new");
  const [preset, setPreset] = useState<string>(disc?.presets[0] ?? "logo");
  async function create() {
    const r = await act("create", () => cb("POST", `/projects/${projectId}/jobs`, {
      title, prompt, role, ...(target === "new" ? { preset, name: title } : { artifact_id: target }),
    }), "Travail lancé");
    if (r) onDone();
  }
  return (
    <Panel className="mb-5" title="Nouveau travail">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Titre</span><input className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Affiche du festival, version nuit" /></label>
        <label className="space-y-1.5">
          <span className="text-[12.5px] text-muted-foreground">Rôle</span>
          <select className={field} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(catalog?.work_roles ?? []).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="text-[12.5px] text-muted-foreground">Œuvre</span>
          <select className={field} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="new">Une nouvelle œuvre</option>
            {artifacts.map((a) => <option key={a.id} value={a.id}>Reprendre « {a.name} »</option>)}
          </select>
        </label>
        {target === "new" && (
          <label className="space-y-1.5">
            <span className="text-[12.5px] text-muted-foreground">Format</span>
            <select className={field} value={preset} onChange={(e) => setPreset(e.target.value)}>
              {Object.entries(catalog?.presets ?? {}).map(([k, p]) => <option key={k} value={k}>{p.label} · {p.width}×{p.height} {p.unit}</option>)}
            </select>
          </label>
        )}
        <label className="space-y-1.5 md:col-span-2"><span className="text-[12.5px] text-muted-foreground">Consigne</span><textarea className={area} rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ce qu'il faut créer : sujet, public, message, ambiance, contraintes." /></label>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Annuler</Button>
        <Button onClick={() => void create()} disabled={!title.trim() || !prompt.trim() || !!busy}>Lancer</Button>
      </div>
    </Panel>
  );
}

function JobDetail({ jobId, base, projectId }: { jobId: string; base: string; projectId: string }) {
  const { data } = useJob(jobId, true);
  const { data: art } = useArtifacts(projectId);
  const { data: pd } = useProject(projectId);
  const navigate = useNavigate();
  if (!data) return null;
  const { job, events } = data;
  const artifacts = art?.artifacts ?? [];
  return (
    <PageShell>
      <PageHeader title={job.title} description={`${ROLE_LABEL[job.role] ?? job.role} · ${JOB_LABEL[job.status]} · ${ago(job.created_at)}${job.model ? ` · ${job.model}` : ""}`}
        actions={<Link to={`${base}/jobs`} className="text-[13px] text-muted-foreground hover:text-foreground">Tous les travaux</Link>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Panel title="Fil de l'agent" flush>
            <ol className="max-h-[520px] space-y-1 overflow-y-auto px-4 py-3 scrollbar-hide">
              {events.map((e) => (
                <li key={e.id} className={cn("text-[12.5px] leading-relaxed", e.kind === "error" ? "text-red-700 dark:text-red-400" : e.kind === "text" ? "whitespace-pre-wrap text-foreground" : e.kind === "review" ? "font-medium" : "text-muted-foreground")}>
                  <span className="mr-2 font-mono text-[10.5px] text-muted-foreground/70">{new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>{e.text}
                </li>
              ))}
              {!events.length && <li className="text-[12.5px] text-muted-foreground">Rien encore.</li>}
            </ol>
          </Panel>
          <Panel title="Consigne"><p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">{job.prompt.replace(/\[source:[0-9a-f-]{36}\]/gi, "").trim()}</p></Panel>
          {job.review_note && <Panel title="Remarques à traiter"><p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{job.review_note}</p></Panel>}
        </div>
        <div className="space-y-4">
          <JobCard job={job} team={pd?.team ?? []} artifacts={artifacts} assets={art?.assets ?? {}} onOpen={(id) => navigate(`${base}/studio/${id}`)} />
          {job.critique && (
            <Panel title={<span className="inline-flex items-center gap-2">Critique de {job.critique.agent_name}<Score value={job.critique.score} /></span>}>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">{job.critique.summary}</p>
              <ul className="mt-2 space-y-1.5">
                {job.critique.comments.map((c, i) => <li key={i} className="text-[12.5px]"><span className="mr-1.5 font-mono text-[10.5px] uppercase text-muted-foreground">{c.severity}</span>{c.comment}</li>)}
              </ul>
            </Panel>
          )}
          {job.summary && <Panel title="Résumé de l'agent"><p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{job.summary}</p></Panel>}
        </div>
      </div>
    </PageShell>
  );
}

export function GalleryTab({ project, base }: TabProps) {
  const [format, setFormat] = useState<Format | "all">("all");
  const [archived, setArchived] = useState(false);
  const { data } = useArtifacts(project.id);
  const { data: all } = useArchived(project.id, archived);
  const { act, busy } = useCbAction();
  const [dialog, ask] = useConfirm();
  const list = (archived ? all ?? [] : data?.artifacts ?? []).filter((a) => format === "all" || a.format === format);
  const assets = { ...(data?.assets ?? {}) };
  const formats = [...new Set((data?.artifacts ?? []).map((a) => a.format))];
  return (
    <PageShell>
      {dialog}
      <PageHeader title="Galerie" description="Toutes les œuvres du projet. Ouvrez-en une dans le Studio pour l'exporter ou la retoucher." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented value={format} onChange={setFormat} options={[{ value: "all", label: "Tout" }, ...formats.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))]} />
        <label className="ml-auto inline-flex items-center gap-2 text-[12.5px] text-muted-foreground"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Voir les archives</label>
      </div>
      {!list.length ? <Empty>Aucune œuvre ici.</Empty> : (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 xl:grid-cols-4">
          {list.map((a) => (
            <div key={a.id} className="group">
              <Link to={`${base}/studio/${a.id}`}><Thumb a={a} assets={assets} className="transition-colors group-hover:border-foreground/30" /></Link>
              <div className="mt-2 flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{a.name}</div>
                  <div className="text-[11.5px] text-muted-foreground">{FORMAT_LABEL[a.format]} · {sizeLabel(a)} · {ARTIFACT_LABEL[a.status]} · v{a.version}</div>
                </div>
                {a.status === "archived" ? (
                  <button disabled={!!busy} onClick={() => void act("restore", () => cb("PATCH", `/artifacts/${a.id}`, { status: "draft" }), "Œuvre restaurée")} title="Restaurer" className="text-muted-foreground hover:text-foreground"><ArrowCounterClockwiseIcon className="h-4 w-4" /></button>
                ) : (
                  <button disabled={!!busy} onClick={() => void act("archive", () => cb("PATCH", `/artifacts/${a.id}`, { status: "archived" }), "Œuvre archivée")} title="Archiver" className="text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100"><ArchiveIcon className="h-4 w-4" /></button>
                )}
                <button disabled={!!busy} title="Supprimer" className="text-muted-foreground opacity-0 hover:text-red-700 group-hover:opacity-100"
                  onClick={async () => { if (await ask({ title: `Supprimer « ${a.name} » ?`, body: "L'œuvre et toutes ses versions disparaissent.", confirm: "Supprimer", danger: true })) void act("delete", () => cb("DELETE", `/artifacts/${a.id}`), "Œuvre supprimée"); }}>
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

function useArchived(projectId: string, on: boolean) {
  return useQuery({
    queryKey: ["cb", "artifacts-all", projectId], enabled: on,
    queryFn: () => cb<{ artifacts: Artifact[] }>("GET", `/projects/${projectId}/artifacts?archived=1`).then((r) => r.artifacts),
  });
}


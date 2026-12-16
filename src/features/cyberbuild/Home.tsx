import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowUpIcon, CaretDownIcon, CheckIcon, CubeIcon, FrameCornersIcon, ImageIcon, MagnifyingGlassIcon, MegaphoneIcon, MicrophoneIcon, PaintBrushIcon, PenNibIcon,
  RulerIcon, ShapesIcon, TreeStructureIcon, WarningIcon, type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { nameFrom } from "@/features/cyberlogie/AppsHome";
import { AgentFace } from "@/features/cyberlogie/ui";
import { Enter, Glide, Stagger, StaggerItem } from "@/features/cyberlogie/motion";
import { AttachmentStrip, DropVeil, useAttachments, useDictation } from "@/features/suite/attachments";
import {
  ago, cb, DISCIPLINE_ORDER, JOB_LABEL, uploadCbAsset, useCatalog, useCbAction, useCbAgents, useCbInbox, useCbStatus, useProjects,
  type Discipline, type Project, type Role,
} from "./api";
import { ArtifactView } from "./render/ArtifactView";
import { Score } from "./studio/JobCard";

// L'accueil de Cyberbuild : même invite que Cyberlogie. On choisit une
// discipline (ou pas), on décrit, on joint ses références ; le projet naît
// avec une équipe créative, la demande part à la direction artistique et l'on
// arrive dans le Studio. Dessous : les projets (vignettes vivantes) et ce qui
// attend une validation.

export const DISCIPLINE_ICON: Record<Discipline, PhosphorIcon> = {
  graphic: PenNibIcon, technical: RulerIcon, marketing: MegaphoneIcon, poster: FrameCornersIcon, diagram: TreeStructureIcon, "3d": CubeIcon, illustration: PaintBrushIcon, mixed: ShapesIcon,
};

/** L'équipe proposée : la direction artistique, les métiers de la discipline, le critique. */
export function proposeTeam(roles: Role[], agents: Array<{ id: string }>): Array<{ agent_id: string; role: Role }> {
  if (!agents.length) return [];
  const wanted: Role[] = [...new Set<Role>(["director", ...roles.filter((r) => r !== "director" && r !== "critic"), "critic"])];
  return wanted.map((role, i) => ({ agent_id: agents[i % agents.length]!.id, role }));
}

export function BuildHome({ workspaceId, root }: { workspaceId: string; root: string }) {
  const [params, setParams] = useSearchParams();
  const { data, isLoading } = useProjects(workspaceId);
  const { data: inbox } = useCbInbox(workspaceId);
  const { data: status } = useCbStatus();
  const { user } = useAuth();
  const meta = (user?.user_metadata ?? {}) as { first_name?: string; full_name?: string; name?: string };
  const first = (meta.first_name || meta.full_name?.split(" ")[0] || meta.name?.split(" ")[0] || "").trim();
  const [tab, setTab] = useState<"projects" | "inbox">(() => (params.get("tab") === "inbox" ? "inbox" : "projects"));
  useEffect(() => { const t = params.get("tab"); if (t === "inbox" || t === "projects") setTab(t); }, [params]);
  const [q, setQ] = useState("");
  const [discipline, setDiscipline] = useState<Discipline>("mixed");
  const [text, setText] = useState("");
  const prompt = useRef<HTMLTextAreaElement>(null);
  const { data: catalog } = useCatalog();
  useEffect(() => { if (params.get("focus") === "1") { prompt.current?.focus(); setParams({}, { replace: true }); } }, [params, setParams]);

  const typing = useRef<number | null>(null);
  useEffect(() => () => { if (typing.current) window.clearInterval(typing.current); }, []);
  const typeIn = (brief: string) => {
    if (typing.current) window.clearInterval(typing.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setText(brief); prompt.current?.focus(); return; }
    let i = 0;
    const step = Math.max(2, Math.ceil(brief.length / 45));
    typing.current = window.setInterval(() => {
      i = Math.min(brief.length, i + step);
      setText(brief.slice(0, i));
      if (i >= brief.length) { window.clearInterval(typing.current!); typing.current = null; prompt.current?.focus(); }
    }, 16);
  };
  const pickDiscipline = (d: Discipline) => {
    setDiscipline(d);
    const idea = catalog?.disciplines[d]?.ideas[0];
    if (idea && !text.trim()) typeIn(idea);
    else prompt.current?.focus();
  };

  const projects = (data?.projects ?? []).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || (p.description ?? "").toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="min-h-full">
      <section className="lv-hero relative flex min-h-[78vh] flex-col items-center justify-center overflow-hidden px-6 pb-36 pt-20 text-white">
        {status && !status.harness && (
          <Enter><span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-[#161616]/60 px-4 py-2 text-[13.5px] font-medium"><WarningIcon className="h-4 w-4 text-amber-300" />Moteur d'agents arrêté : les demandes attendront</span></Enter>
        )}
        <Enter delay={0.06}><h1 className="mt-6 text-center text-[34px] font-semibold tracking-tight md:text-[42px]">{first ? `Que crée-t-on, ${first} ?` : "Que crée-t-on ?"}</h1></Enter>
        <Enter delay={0.12} className="flex w-full justify-center">
          <Prompt workspaceId={workspaceId} root={root} inputRef={prompt} text={text}
            setText={(t) => { if (typing.current) { window.clearInterval(typing.current); typing.current = null; } setText(t); }}
            discipline={discipline} setDiscipline={setDiscipline} />
        </Enter>
        <Stagger className="mt-5 flex max-w-[820px] flex-wrap justify-center gap-2">
          {DISCIPLINE_ORDER.filter((d) => d !== "mixed").map((d) => {
            const Icon = DISCIPLINE_ICON[d];
            return (
              <StaggerItem key={d}>
                <button onClick={() => pickDiscipline(d)} aria-pressed={discipline === d}
                  className={cn("inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-200 hover:-translate-y-0.5",
                    discipline === d ? "border-white/60 bg-[#161616]/85" : "border-white/20 bg-[#161616]/55 hover:bg-[#161616]/75")}>
                  <Icon className="h-4 w-4" />{catalog?.disciplines[d]?.label ?? d}
                </button>
              </StaggerItem>
            );
          })}
        </Stagger>
      </section>

      <section className="relative z-[1] mx-3 -mt-24 rounded-t-[28px] border border-b-0 border-border/60 bg-background px-5 pb-10 pt-5 md:mx-6 md:px-7">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border border-border/80 p-1">
            <div className="relative">
              <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setTab("projects"); }} placeholder="Rechercher" className="h-8 w-40 rounded-full bg-transparent pl-8 pr-2 text-[13px] outline-none" />
            </div>
            {([["projects", "Mes projets"], ["inbox", inbox?.length ? `À valider ${inbox.length}` : "À valider"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={cn("relative isolate h-8 rounded-full px-3.5 text-[13px] transition-colors", tab === k ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {tab === k && <Glide id="cb-home-tab" className="rounded-full bg-accent" />}{label}
              </button>
            ))}
          </div>
        </div>
        <Enter id={tab} className="mt-5">
          {tab === "projects" && (isLoading ? null : !projects.length ? (
            <div className="rounded-2xl border border-dashed border-border/80 px-6 py-12 text-center text-[13px] text-muted-foreground">
              {q ? "Aucun projet ne correspond." : "Aucun projet pour l'instant. Décrivez le premier ci-dessus : un logo, une affiche, un plan, une scène 3D…"}
            </div>
          ) : (
            <Stagger className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {projects.map((p) => <StaggerItem key={p.id}><ProjectCard project={p} root={root} assets={data?.assets ?? {}} /></StaggerItem>)}
            </Stagger>
          ))}
          {tab === "inbox" && (
            !inbox?.length ? <div className="rounded-2xl border border-dashed border-border/80 px-6 py-12 text-center text-[13px] text-muted-foreground">Rien n'attend votre validation.</div> : (
              <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/70">
                {inbox.map((j) => (
                  <Link key={j.id} to={`${root}/${j.project_id}/studio${j.artifact_id ? `/${j.artifact_id}` : ""}`} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/40">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium">{j.title}</span>
                      <span className="block truncate text-[12px] text-muted-foreground">{j.project_name}{j.critique ? ` · ${j.critique.agent_name} : ${j.critique.summary}` : ""}</span>
                    </span>
                    {j.critique && <Score value={j.critique.score} />}
                    <span className="shrink-0 text-[12px] text-muted-foreground">{ago(j.finished_at)}</span>
                  </Link>
                ))}
              </div>
            )
          )}
        </Enter>
      </section>
    </div>
  );
}

function Prompt({ workspaceId, root, inputRef, text, setText, discipline, setDiscipline }: {
  workspaceId: string; root: string; inputRef: React.RefObject<HTMLTextAreaElement | null>; text: string; setText: (s: string) => void;
  discipline: Discipline; setDiscipline: (d: Discipline) => void;
}) {
  const navigate = useNavigate();
  const { act, busy } = useCbAction();
  const { data: catalog } = useCatalog();
  const { data: agents } = useCbAgents(workspaceId);
  const [mode, setMode] = useState<"build" | "plan">("build");
  const files = useAttachments((f) => uploadCbAsset(workspaceId, null, f));
  const dictation = useDictation((t) => setText(text ? `${text.trimEnd()} ${t}` : t));
  const info = catalog?.disciplines[discipline];
  const team = useMemo(() => proposeTeam(info?.roles ?? ["director", "designer", "critic"], agents ?? []), [info, agents]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text, inputRef]);

  async function create() {
    const typed = text.trim();
    if ((!typed && !files.ids.length) || busy || files.busy) return;
    const brief = typed || "Crée à partir de ces images de référence.";
    const r = await act("create", () => cb<{ project: Project }>("POST", "/projects", {
      workspace_id: workspaceId, name: typed ? nameFrom(typed) : "Nouveau projet", description: brief.slice(0, 300), discipline, agents: team, brief, brief_mode: mode, brief_assets: files.ids,
    }));
    if (r) navigate(`${root}/${r.project.id}/studio`);
  }

  const Icon = DISCIPLINE_ICON[discipline];
  return (
    <div {...files.dropProps} className="relative mt-8 w-full max-w-[760px] rounded-[28px] border border-white/10 bg-[#161616] p-3 text-white shadow-[0_8px_30px_rgba(0,0,0,0.18)]">
      <DropVeil show={files.dragging}>Déposez vos références, croquis, logos</DropVeil>
      {files.input}
      <AttachmentStrip items={files.items} onRemove={files.remove} className="px-2 pb-1 pt-1" />
      <textarea ref={inputRef} rows={2} value={text} onChange={(e) => setText(e.target.value)} onPaste={files.onPaste}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void create(); } }}
        placeholder={files.items.length ? "Que faut-il créer à partir de ces images ?" : info && discipline !== "mixed" ? `${info.label} : ${info.blurb.toLowerCase()}…` : "Un logo, une affiche, un plan coté, une campagne, une scène 3D…"}
        className="max-h-[240px] min-h-[56px] w-full resize-none bg-transparent px-3 pt-2 text-[16px] leading-relaxed text-white outline-none placeholder:text-white/45 scrollbar-hide" />
      <div className="mt-1 flex items-center gap-2 px-1">
        <button onClick={files.pick} aria-label="Joindre des références" title="Joindre des références"
          className="grid h-9 w-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"><ImageIcon className="h-5 w-5" /></button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13.5px] text-white/90 hover:bg-white/10"><Icon className="h-4 w-4" />{info?.label ?? "Tout type"}<CaretDownIcon className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            {DISCIPLINE_ORDER.map((d) => {
              const I = DISCIPLINE_ICON[d];
              return (
                <DropdownMenuItem key={d} onClick={() => setDiscipline(d)} className="items-start gap-2 py-2">
                  <I className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{catalog?.disciplines[d]?.label ?? d}</div><div className="text-[12px] text-muted-foreground">{catalog?.disciplines[d]?.blurb}</div></div>
                  {d === discipline && <CheckIcon className="mt-0.5 h-3.5 w-3.5" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        {team.length > 0 && (
          <span className="hidden items-center -space-x-1.5 sm:flex" title={`${team.length} rôles dans l'équipe proposée`}>
            {[...new Map(team.map((m) => [m.agent_id, m])).values()].slice(0, 4).map((m) => {
              const a = agents?.find((x) => x.id === m.agent_id);
              return <AgentFace key={m.agent_id} agent={a ?? null} className="h-6 w-6 border-2 border-[#161616]" />;
            })}
          </span>
        )}
        <div className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium text-white/90 hover:bg-white/10">{mode === "build" ? "Créer" : "Direction"}<CaretDownIcon className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            {([["build", "Créer", "L'équipe se met au travail tout de suite."], ["plan", "Direction", "Une note d'intention et un plan de travaux, à valider d'abord."]] as const).map(([v, l, h]) => (
              <DropdownMenuItem key={v} onClick={() => setMode(v)} className="items-start gap-2 py-2">
                <CheckIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", mode === v ? "opacity-100" : "opacity-0")} />
                <div><div className="text-[13px] font-medium">{l}</div><div className="text-[12px] text-muted-foreground">{h}</div></div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {dictation.supported && (
          <button onClick={dictation.toggle} aria-label={dictation.on ? "Arrêter la dictée" : "Dicter"} className={cn("grid h-9 w-9 place-items-center rounded-full transition-colors hover:bg-white/10", dictation.on ? "animate-pulse text-red-300" : "text-white/80")}>
            <MicrophoneIcon className="h-5 w-5" />
          </button>
        )}
        <button onClick={() => void create()} disabled={(!text.trim() && !files.ids.length) || files.busy || !!busy} aria-label="Créer"
          className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#1c1c1c] transition-opacity disabled:opacity-30">
          <ArrowUpIcon weight="bold" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function hueOf(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

function ProjectCard({ project: p, root, assets }: { project: Project; root: string; assets: Record<string, string> }) {
  const { data: catalog } = useCatalog();
  const h = hueOf(p.slug);
  const Icon = DISCIPLINE_ICON[p.discipline];
  const active = (p.jobs?.running ?? 0) + (p.jobs?.queued ?? 0);
  const review = p.jobs?.review ?? 0;
  return (
    <Link to={`${root}/${p.id}/studio`} className="group block">
      <div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-border/70 bg-muted transition-[border-color,transform,box-shadow] duration-300 group-hover:-translate-y-1 group-hover:border-foreground/25 group-hover:shadow-[0_12px_28px_-18px_rgba(0,0,0,0.45)]">
        {p.cover?.content ? (
          <div className="absolute inset-0 bg-[#f4f3f1] p-3 dark:bg-[#202020]"><ArtifactView artifact={p.cover} content={p.cover.content} assets={assets} thumb className="pointer-events-none" /></div>
        ) : (
          <div className="absolute inset-0 grid place-items-center" style={{ background: `linear-gradient(135deg, hsl(${h} 45% 88%), hsl(${(h + 40) % 360} 50% 78%))` }}>
            <Icon className="h-10 w-10 transition-transform duration-500 group-hover:scale-110" style={{ color: `hsl(${h} 30% 30%)` }} />
          </div>
        )}
        {(active > 0 || review > 0) && (
          <span className="absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-background/95 px-2.5 py-0.5 text-[11.5px] font-medium">
            {active > 0 && <><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />{active} {JOB_LABEL.running.toLowerCase()}</>}
            {review > 0 && <span className="text-amber-700 dark:text-amber-400">{active > 0 ? " · " : ""}{review} à valider</span>}
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-start gap-2.5 px-0.5">
        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md" style={{ background: `hsl(${h} 45% 88%)`, color: `hsl(${h} 30% 30%)` }}><Icon className="h-3.5 w-3.5" /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-medium">{p.name}</div>
          <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted-foreground">
            <span className="truncate">{catalog?.disciplines[p.discipline]?.label ?? p.discipline}</span>
            {!!p.artifacts && <span>· {p.artifacts} œuvre{p.artifacts > 1 ? "s" : ""}</span>}
            <span className="ml-auto shrink-0">{ago(p.updated_at)}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}

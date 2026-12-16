import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon, CaretDownIcon, CaretRightIcon, ChatCircleIcon, CheckIcon, CircleNotchIcon, CopyIcon, CursorClickIcon, MicrophoneIcon, XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AgentFace } from "@/features/cyberlogie/ui";
import { Stagger, StaggerItem } from "@/features/cyberlogie/motion";
import { AttachButton, AttachmentStrip, DropVeil, ImageGrid, useAttachments, useDictation, type SuiteAsset } from "@/features/suite/attachments";
import { cn } from "@/lib/utils";
import {
  cb, cbBase, uploadCbAsset, useCatalog, useCbChat,
  type Artifact, type CbAsset, type ChatMessage, type ChatMode, type Job, type Mission, type Project, type TeamMember,
} from "../api";
import { ArtifactView } from "../render/ArtifactView";
import { JobCard, MissionCard } from "./JobCard";

// La discussion du Studio de Cyberbuild : on parle à la direction artistique,
// qui répartit le travail. Ses travaux et ses missions deviennent des cartes
// vivantes (vignettes des œuvres), ses comptes rendus arrivent au fil de l'eau.

export interface ArtSelection { artifactId: string; artifactName: string; target: string | null; tag: string; text: string; x: number; y: number }

export function withSelection(text: string, s: ArtSelection | null): string {
  if (!s) return text;
  const where = `à ${Math.round(s.x * 100)} % de la largeur, ${Math.round(s.y * 100)} % de la hauteur`;
  return `${text}\n\n[Élément sélectionné · œuvre « ${s.artifactName} » (${s.artifactId}) · ${s.target ?? `<${s.tag}>`}${s.text ? ` « ${s.text.replace(/»/g, "\"")} »` : ""} · ${where}]`;
}
const SELECTION_RE = /\n\n\[Élément sélectionné · œuvre « (.+?) » \(([0-9a-f-]{36})\) · (.+?)( « .*? »)? · à .+\]$/s;

const MODES: Array<{ value: ChatMode; label: string; hint: string }> = [
  { value: "build", label: "Créer", hint: "La direction artistique confie le travail à l'équipe." },
  { value: "chat", label: "Discuter", hint: "Conseils, critique, idées, sans rien lancer." },
  { value: "plan", label: "Direction", hint: "Une note d'intention et un plan de travaux, à valider." },
];

type Action = ChatMessage["actions"][number];
const resultOf = (a: Action): Record<string, unknown> => { try { return JSON.parse(a.result) as Record<string, unknown>; } catch { return {}; } };
const jobId = (a: Action) => (a.name === "create_job" ? (resultOf(a).job as string | undefined) ?? null : null);
const missionId = (a: Action) => (a.name === "orchestrate" || a.name === "decline" ? (resultOf(a).mission as string | undefined) ?? null : null);
const imageArtifact = (a: Action) => (a.name === "generate_image" ? (resultOf(a).artifact_id as string | undefined) ?? null : null);
const carded = (a: Action) => !!(jobId(a) || missionId(a) || imageArtifact(a));

function actionLine(a: Action): string {
  switch (a.name) {
    case "project_overview": return "Regardé le projet";
    case "orchestrate": return `Lancé la mission « ${String(a.args.title ?? "")} »`;
    case "create_job": return `Confié « ${String(a.args.title ?? "")} »`;
    case "decline": return "Lancé les déclinaisons";
    case "list_artifacts": return "Regardé les œuvres";
    case "read_artifact": return "Lu une œuvre";
    case "critique": return "Fait critiquer une œuvre";
    case "list_jobs": return "Regardé les travaux";
    case "get_job": return "Lu un travail";
    case "revise_job": return "Renvoyé un travail à son agent";
    case "cancel_job": return "Annulé un travail";
    case "missions": return "Regardé les missions";
    case "cancel_mission": return "Arrêté une mission";
    case "set_brand": return "Réglé la charte";
    case "generate_image": return "Généré une image";
    case "references": return "Relu les références";
    default: return a.name;
  }
}

const LOOKS = new Set(["project_overview", "list_artifacts", "read_artifact", "list_jobs", "get_job", "missions", "references"]);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const time = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

type Segment = { kind: "steps"; actions: Action[] } | { kind: "job"; job: Job } | { kind: "mission"; mission: Mission } | { kind: "image"; artifact: Artifact };

function segmentsOf(actions: Action[], jobs: Map<string, Job>, missions: Map<string, Mission>, artifacts: Map<string, Artifact>): Segment[] {
  const out: Segment[] = [];
  for (const a of actions) {
    const j = jobId(a), m = missionId(a), im = imageArtifact(a);
    if (j && jobs.get(j)) { out.push({ kind: "job", job: jobs.get(j)! }); continue; }
    if (m && missions.get(m)) { out.push({ kind: "mission", mission: missions.get(m)! }); continue; }
    if (im && artifacts.get(im)) { out.push({ kind: "image", artifact: artifacts.get(im)! }); continue; }
    if (carded(a)) continue;
    const last = out[out.length - 1];
    if (last?.kind === "steps") last.actions.push(a);
    else out.push({ kind: "steps", actions: [a] });
  }
  return out;
}

export function BuildChat({ project, team, jobs, missions, artifacts, assets, selection, onClearSelection, picking, onPick, onOpen, openId, className }: {
  project: Project; team: TeamMember[]; jobs: Job[]; missions: Mission[]; artifacts: Artifact[]; assets: Record<string, string>;
  selection: ArtSelection | null; onClearSelection: () => void; picking: boolean; onPick: (on: boolean) => void;
  onOpen: (artifactId: string) => void; openId: string | null; className?: string;
}) {
  const qc = useQueryClient();
  const briefPending = !!project.settings?.brief;
  const { data } = useCbChat(project.id, briefPending);
  const { data: catalog } = useCatalog();
  const messages = data?.messages ?? [];
  const live = data?.live ?? null;
  const chatAssets = data?.assets ?? {};
  const lead = team.find((m) => m.role === "director") ?? team[0];
  const leadAgent = lead?.agent ? { id: lead.agent.id, name: lead.agent.name, avatar_url: lead.agent.avatar_url } : null;
  const leadName = lead?.agent?.name ?? "La direction artistique";
  const [mode, setMode] = useState<ChatMode>("build");
  const [text, setText] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [sentAssets, setSentAssets] = useState<SuiteAsset[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const reduce = useReducedMotion();
  const files = useAttachments((f) => uploadCbAsset(project.workspace_id, project.id, f));
  const jobMap = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  const missionMap = useMemo(() => new Map(missions.map((m) => [m.id, m])), [missions]);
  const artMap = useMemo(() => new Map(artifacts.map((a) => [a.id, a])), [artifacts]);

  const known = useRef<Set<number> | null>(null);
  if (known.current === null && data) known.current = new Set(messages.map((m) => m.id));
  const enter = (id: number) => (reduce || !known.current || known.current.has(id) ? false as const : { opacity: 0, y: 10 });

  const wasLive = useRef(false);
  useEffect(() => {
    if (wasLive.current && !live) void qc.invalidateQueries({ queryKey: ["cb"] });
    wasLive.current = !!live;
  }, [live, qc]);
  const created = live?.actions.filter(carded).length ?? 0;
  useEffect(() => {
    if (!created) return;
    for (const k of ["jobs", "missions", "artifacts"]) void qc.invalidateQueries({ queryKey: ["cb", k, project.id] });
  }, [created, project.id, qc]);
  const updates = messages.filter((m) => m.kind === "update").length;
  useEffect(() => {
    if (!updates) return;
    for (const k of ["jobs", "missions", "artifacts"]) void qc.invalidateQueries({ queryKey: ["cb", k, project.id] });
  }, [updates, project.id, qc]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [messages.length, live?.actions.length, sending]);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  useEffect(() => { if (selection) input.current?.focus(); }, [selection]);
  const dictation = useDictation((t) => setText((s) => (s ? `${s.trimEnd()} ${t}` : t)));

  async function send(value: string) {
    const ids = files.ids;
    if ((!value.trim() && !ids.length) || sending || live || files.busy) return;
    const content = withSelection(value.trim(), selection);
    setText("");
    setSending(content || " ");
    setSentAssets(files.assets);
    files.clear();
    onClearSelection();
    try {
      await cb("POST", `/projects/${project.id}/chat`, { text: content, mode, asset_ids: ids });
      await qc.invalidateQueries({ queryKey: ["cb", "chat", project.id] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setText(value);
    } finally {
      setSending(null);
      setSentAssets([]);
    }
  }

  const imagesOf = (m: ChatMessage) => (m.asset_ids ?? []).map((id) => chatAssets[id]).filter((a): a is CbAsset => !!a);
  const ideas = catalog?.disciplines[project.discipline]?.ideas ?? [];
  const review = jobs.filter((j) => j.status === "review").length;
  const current = openId ? artMap.get(openId) : undefined;
  const suggestions = [
    review ? "Qu'est-ce qui attend ma validation ?" : null,
    current ? `Critique « ${current.name} »` : null,
    current && current.status !== "draft" ? `Décline « ${current.name} » pour les réseaux sociaux` : null,
    "Propose trois pistes créatives différentes",
    "Fixe la charte du projet",
  ].filter((x): x is string => !!x).slice(0, 4);
  const empty = !messages.length && !live && !sending;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-hide">
        <div className="space-y-6 pb-4 pt-3">
          {empty && briefPending && project.settings.brief && (
            <>
              <UserBubble content={project.settings.brief} onOpen={onOpen} />
              <div className="flex gap-3">
                <AgentFace agent={leadAgent} className="mt-0.5 h-7 w-7" />
                <div className="pt-1 text-[13.5px] text-muted-foreground"><span className="cl-shimmer inline-flex items-center gap-2"><CircleNotchIcon className="h-3.5 w-3.5 animate-spin" />Je lis votre demande…</span></div>
              </div>
            </>
          )}
          {empty && !briefPending && (
            <div className="pt-12 text-center">
              <AgentFace agent={leadAgent} className="h-14 w-14" />
              <p className="mt-4 text-[17px] font-medium tracking-tight">Que crée-t-on ?</p>
              <p className="mx-auto mt-1.5 max-w-[36ch] text-[13px] text-muted-foreground">{leadName} pose l'intention, confie le travail à l'équipe et fait critiquer chaque œuvre avant de vous la montrer.</p>
              <Stagger className="mx-auto mt-7 grid max-w-sm gap-2 text-left">
                {(ideas.length ? ideas : ["Un logo et sa carte de visite", "Une affiche pour un concert", "Le schéma d'un processus de commande"]).map((s) => (
                  <StaggerItem key={s}>
                    <button onClick={() => void send(s)} className="group/s flex w-full items-center gap-2 rounded-xl border border-border/80 px-3.5 py-2.5 text-left text-[13px] transition-colors hover:border-foreground/30 hover:bg-accent/40">
                      <span className="flex-1">{s}</span><ArrowUpIcon className="h-3.5 w-3.5 shrink-0 rotate-45 text-muted-foreground opacity-0 transition-opacity group-hover/s:opacity-100" />
                    </button>
                  </StaggerItem>
                ))}
              </Stagger>
            </div>
          )}

          {messages.map((m) => (
            <motion.div key={m.id} initial={enter(m.id)} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
              {m.role === "user" ? <UserBubble content={m.content} images={imagesOf(m)} onOpen={onOpen} />
                : m.kind === "update" ? <UpdateNote m={m} agent={leadAgent} name={leadName} mission={m.mission_id ? missionMap.get(m.mission_id) : undefined} />
                  : (
                    <AssistantMessage m={m} agent={leadAgent} name={leadName}>
                      {segmentsOf(m.actions, jobMap, missionMap, artMap).filter((g) => g.kind !== "steps").map((g, i) => (
                        <Card key={i} g={g} team={team} artifacts={artifacts} assets={assets} onOpen={onOpen} openId={openId} />
                      ))}
                    </AssistantMessage>
                  )}
            </motion.div>
          ))}

          {sending && !messages.some((m) => m.role === "user" && m.content === sending) && <UserBubble content={sending} images={sentAssets} pending onOpen={onOpen} />}

          {(live || sending) && (
            <div className="flex gap-3">
              <AgentFace agent={leadAgent} className="mt-0.5 h-7 w-7" />
              <div className="min-w-0 flex-1 space-y-1.5 pt-0.5 text-[13.5px]">
                <div className="text-[12px] font-medium text-muted-foreground">{leadName}</div>
                {(() => {
                  const segs = segmentsOf(live?.actions ?? [], jobMap, missionMap, artMap);
                  const tail = segs[segs.length - 1];
                  return (
                    <>
                      {segs.map((g, i) => (
                        <motion.div key={i} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                          {g.kind === "steps" ? <ActionGroup actions={g.actions} live={i === segs.length - 1} /> : <Card g={g} team={team} artifacts={artifacts} assets={assets} onOpen={onOpen} openId={openId} />}
                        </motion.div>
                      ))}
                      {(!tail || tail.kind !== "steps") && (
                        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                          <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" /><span className="cl-shimmer">{!tail ? (live?.mode === "chat" ? "Regarde…" : "Réfléchit…") : "Continue…"}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>

      {!live && !sending && !empty && (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-2 scrollbar-hide">
          {suggestions.map((s) => (
            <button key={s} onClick={() => void send(s)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-background px-3 py-1 text-[12.5px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground">
              <ChatCircleIcon className="h-3.5 w-3.5" />{s}
            </button>
          ))}
        </div>
      )}

      <div className="shrink-0 px-3 pb-3">
        <div {...files.dropProps} className="relative rounded-[20px] border border-border bg-background p-2 transition-colors focus-within:border-foreground/30">
          <DropVeil show={files.dragging}>Déposez une référence, un croquis, un logo</DropVeil>
          {files.input}
          <AttachmentStrip items={files.items} onRemove={files.remove} className="mx-1 mb-1.5" />
          {selection && (
            <div className="mx-1 mb-1.5 flex items-center gap-2 rounded-lg border border-[#6d5bd0]/30 bg-[#6d5bd0]/[0.06] px-2.5 py-1.5 text-[12px]">
              <CursorClickIcon className="h-3.5 w-3.5 shrink-0 text-[#6d5bd0]" />
              <span className="min-w-0 flex-1 truncate"><span className="font-mono">{selection.target ?? `<${selection.tag}>`}</span> {selection.text ? `« ${selection.text} »` : ""} <span className="text-muted-foreground">sur {selection.artifactName}</span></span>
              <button onClick={onClearSelection} aria-label="Retirer l'élément" className="text-muted-foreground hover:text-foreground"><XIcon className="h-3.5 w-3.5" /></button>
            </div>
          )}
          <textarea
            ref={input} rows={1} value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
            onPaste={files.onPaste}
            placeholder={selection ? "Que faut-il changer sur cet élément ?" : files.items.length ? "Qu'en faire ?" : `Demandez à ${leadName}…`}
            className="max-h-[220px] min-h-[44px] w-full resize-none bg-transparent px-2.5 py-2 text-[14px] outline-none scrollbar-hide placeholder:text-muted-foreground/80"
          />
          <div className="flex items-center gap-1.5 px-1">
            <AttachButton onClick={files.pick} label="Joindre une référence" />
            <button onClick={() => onPick(!picking)} disabled={!openId} aria-pressed={picking} title={openId ? "Cliquez un élément de l'œuvre pour le citer" : "Ouvrez une œuvre"}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors disabled:opacity-40",
                picking ? "border-[#6d5bd0]/50 bg-[#6d5bd0]/10 text-[#6d5bd0]" : "border-border text-muted-foreground hover:text-foreground")}>
              <CursorClickIcon className="h-4 w-4" />Sélectionner
            </button>
            <div className="flex-1" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="inline-flex h-8 items-center gap-1 rounded-full border border-border px-3 text-[12.5px] font-medium hover:bg-accent">{MODES.find((m) => m.value === mode)!.label}<CaretDownIcon className="h-3 w-3" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {MODES.map((m) => (
                  <DropdownMenuItem key={m.value} onClick={() => setMode(m.value)} className="items-start gap-2 py-2">
                    <CheckIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", m.value === mode ? "opacity-100" : "opacity-0")} />
                    <div><div className="text-[13px] font-medium">{m.label}</div><div className="text-[12px] text-muted-foreground">{m.hint}</div></div>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {dictation.supported && (
              <button onClick={dictation.toggle} aria-label={dictation.on ? "Arrêter la dictée" : "Dicter"} aria-pressed={dictation.on}
                className={cn("grid h-8 w-8 place-items-center rounded-full border transition-colors", dictation.on ? "animate-pulse border-red-500/50 text-red-600" : "border-border text-muted-foreground hover:text-foreground")}>
                <MicrophoneIcon className="h-4 w-4" />
              </button>
            )}
            <button onClick={() => void send(text)} disabled={(!text.trim() && !files.ids.length) || files.busy || !!sending || !!live} aria-label="Envoyer"
              className="grid h-8 w-8 place-items-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-25">
              <ArrowUpIcon weight="bold" className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Card({ g, team, artifacts, assets, onOpen, openId }: { g: Segment; team: TeamMember[]; artifacts: Artifact[]; assets: Record<string, string>; onOpen: (id: string) => void; openId: string | null }) {
  if (g.kind === "job") return <JobCard job={g.job} team={team} artifacts={artifacts} assets={assets} onOpen={onOpen} selected={!!g.job.artifact_id && g.job.artifact_id === openId} />;
  if (g.kind === "mission") return <MissionCard mission={g.mission} team={team} artifacts={artifacts} assets={assets} onOpen={onOpen} />;
  if (g.kind === "image") {
    return (
      <button onClick={() => onOpen(g.artifact.id)} className="block w-full max-w-[320px] overflow-hidden rounded-xl border border-border text-left">
        <div className="aspect-square bg-muted"><ArtifactView artifact={g.artifact} content={g.artifact.content} assets={assets} thumb /></div>
        <div className="truncate px-3 py-2 text-[12.5px]">{g.artifact.name}</div>
      </button>
    );
  }
  return null;
}

function UserBubble({ content, pending, images = [], onOpen }: { content: string; pending?: boolean; images?: SuiteAsset[]; onOpen: (id: string) => void }) {
  const m = content.match(SELECTION_RE);
  const text = m ? content.slice(0, m.index) : content;
  const blank = !text.trim() || (images.length > 0 && text.trim() === "Voici des images.");
  return (
    <div className="flex flex-col items-end gap-1.5">
      <ImageGrid assets={images} base={cbBase()} align="end" className={cn("max-w-[85%]", pending && "opacity-70")} />
      {m && (
        <button onClick={() => onOpen(m[2]!)} className="inline-flex max-w-[85%] items-center gap-1.5 truncate rounded-full border border-[#6d5bd0]/30 px-2.5 py-0.5 text-[11.5px] text-muted-foreground hover:text-foreground">
          <CursorClickIcon className="h-3 w-3 shrink-0 text-[#6d5bd0]" /><span className="font-mono">{m[3]}</span><span className="truncate">{m[4] ?? ""}</span><span>· {m[1]}</span>
        </button>
      )}
      {!blank && <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-[20px] bg-muted px-4 py-2.5 text-[14px] leading-relaxed", pending && "opacity-70")}>{text}</div>}
    </div>
  );
}

function summaryOf(actions: Action[]): string {
  const looks = actions.filter((a) => LOOKS.has(a.name)).length;
  const parts: string[] = [];
  if (looks) parts.push(plural(looks, "vérification", "vérifications"));
  parts.push(...new Set(actions.filter((a) => !LOOKS.has(a.name)).map((a) => actionLine(a).toLowerCase())));
  const s = parts.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function ActionGroup({ actions, live }: { actions: Action[]; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  if (!actions.length) return null;
  const failed = actions.filter((a) => a.result.startsWith("ERROR")).length;
  const last = actions[actions.length - 1]!;
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} className="flex max-w-full items-center gap-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground">
        {live ? <CircleNotchIcon className="h-3.5 w-3.5 shrink-0 animate-spin" /> : failed ? <XIcon className="h-3.5 w-3.5 shrink-0 text-red-600" /> : <CheckIcon className="h-3.5 w-3.5 shrink-0" />}
        <span className={cn("min-w-0 truncate", live && "cl-shimmer")}>{live ? `${actionLine(last)}…` : summaryOf(actions)}</span>
        {actions.length > 1 && <span className="shrink-0 text-muted-foreground/60">· {plural(actions.length, "étape", "étapes")}{failed ? `, ${failed} en échec` : ""}</span>}
        <CaretRightIcon className={cn("h-3 w-3 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="steps" className="overflow-hidden" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="ml-[7px] mt-1 space-y-0.5 border-l border-border/70 pl-3">
              {actions.map((a, i) => {
                const ko = a.result.startsWith("ERROR");
                return (
                  <div key={i} className={cn("flex items-center gap-1.5 truncate text-[13px]", ko ? "text-red-700 dark:text-red-400" : "text-muted-foreground")} title={a.result.slice(0, 400)}>
                    {ko ? <XIcon className="h-3.5 w-3.5 shrink-0" /> : <CheckIcon className="h-3.5 w-3.5 shrink-0" />}<span className="truncate">{actionLine(a)}{ko ? " : échec" : ""}</span>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AssistantMessage({ m, agent, name, children }: { m: ChatMessage; agent: { id: string; name: string; avatar_url: string | null | undefined } | null; name: string; children?: React.ReactNode }) {
  const others = m.actions.filter((a) => !carded(a));
  const cards = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <div className="group flex gap-3">
      <AgentFace agent={agent} className="mt-0.5 h-7 w-7" />
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-muted-foreground">{name}</div>
        {others.length > 0 && <div className="mt-1.5"><ActionGroup actions={others} /></div>}
        <div className="prose prose-sm mt-1.5 max-w-none text-[14px] leading-relaxed dark:prose-invert"><AgentMarkdown content={m.content} /></div>
        {cards.length > 0 && <div className="mt-3 space-y-2.5">{cards}</div>}
        <div className="mt-2 flex items-center gap-3 text-[11.5px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
          <button onClick={() => { void navigator.clipboard.writeText(m.content); toast.success("Copié"); }} className="inline-flex items-center gap-1 hover:text-foreground"><CopyIcon className="h-3.5 w-3.5" />Copier</button>
          <span>{time(m.created_at)}</span>
        </div>
      </div>
    </div>
  );
}

function UpdateNote({ m, agent, name, mission }: { m: ChatMessage; agent: { id: string; name: string; avatar_url: string | null | undefined } | null; name: string; mission?: Mission }) {
  return (
    <div className="flex gap-3">
      <AgentFace agent={agent} className="mt-0.5 h-5 w-5 opacity-80" />
      <div className="min-w-0 flex-1 border-l-2 border-border pl-3">
        <div className="text-[11.5px] text-muted-foreground">{name}{mission ? ` · ${mission.title}` : ""} · {time(m.created_at)}</div>
        <div className="prose prose-sm mt-0.5 max-w-none text-[13px] leading-relaxed text-foreground/90 dark:prose-invert"><AgentMarkdown content={m.content} /></div>
      </div>
    </div>
  );
}


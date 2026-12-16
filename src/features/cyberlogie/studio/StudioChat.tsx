import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpIcon, CaretDownIcon, CaretRightIcon, ChatCircleIcon, CheckIcon, CircleNotchIcon, CopyIcon, CursorClickIcon, MicrophoneIcon, XIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AttachButton, AttachmentStrip, DropVeil, ImageGrid, useAttachments, useDictation, type SuiteAsset } from "@/features/suite/attachments";
import { cl, clBase, uploadClAsset, useChat, useCiRuns, useMissions, ROLE_LABEL, type ChatMessage, type ChatMode, type ClApp, type ClAsset, type ClTask, type Mission, type TeamMember } from "../api";
import { AgentFace } from "../ui";
import { Stagger, StaggerItem } from "../motion";
import { MissionCard } from "./MissionCard";
import { TaskCard } from "./TaskCard";

// La discussion du Studio : on parle à l'agent de tête de l'équipe, qui agit.
// Son tour se suit en direct (chaque outil apparaît quand il le prend), les
// tâches qu'il crée deviennent des cartes vivantes.

export interface Selection { path: string; tag: string; text: string; selector: string }

const SELECTION_RE = /\n\n\[Élément sélectionné · page (.+?) · <([\w-]+)> « (.*?) » · sélecteur (.+)\]$/s;

export function withSelection(text: string, s: Selection | null): string {
  if (!s) return text;
  return `${text}\n\n[Élément sélectionné · page ${s.path} · <${s.tag}> « ${s.text.replace(/»/g, "\"")} » · sélecteur ${s.selector}]`;
}

function splitSelection(content: string): { text: string; sel: Selection | null } {
  const m = content.match(SELECTION_RE);
  if (!m) return { text: content, sel: null };
  return { text: content.slice(0, m.index), sel: { path: m[1]!, tag: m[2]!, text: m[3]!, selector: m[4]! } };
}

const MODES: Array<{ value: ChatMode; label: string; hint: string }> = [
  { value: "build", label: "Construire", hint: "L'équipe agit : tâches, CI, staging." },
  { value: "chat", label: "Discuter", hint: "Questions et plan, sans rien changer." },
  { value: "plan", label: "Planifier", hint: "Une spec découpée en tâches, à valider." },
];

const base = (p: unknown) => String(p ?? "").split("/").pop() || String(p ?? "");
function actionLine(a: ChatMessage["actions"][number]): string {
  const env = String(a.args.environment ?? "");
  switch (a.name) {
    case "app_overview": return "Regardé l'état de l'application";
    case "list_tasks": return "Regardé les tâches";
    case "get_task": return "Lu une tâche";
    case "list_files": return a.args.prefix ? `Parcouru « ${String(a.args.prefix)} »` : "Parcouru le dépôt";
    case "read_file": return `Lu « ${base(a.args.path)} »`;
    case "start_task": return "Lancé une tâche";
    case "revise_task": return "Renvoyé une tâche à son agent";
    case "cancel_task": return "Annulé une tâche";
    case "write_spec": return "Rédige une spec";
    case "run_ci": return "Lancé la CI sur main";
    case "deploy": return `Demandé un déploiement en ${env}`;
    case "create_release": return "Créé une release";
    case "env_logs": return `Lu le journal (${env})`;
    case "query_database": return `Interrogé la base (${env})`;
    case "security_scan": return "Lancé l'analyse de sécurité";
    case "observability": return `Regardé le trafic et les erreurs (${env})`;
    case "create_task": return `Créé la tâche « ${String(a.args.title ?? "")} »`;
    case "orchestrate": return `Lancé la mission « ${String(a.args.title ?? "")} »`;
    case "missions": return "Regardé les missions";
    case "cancel_mission": return "Arrêté une mission";
    case "look_at_preview": return `Regardé l'aperçu${a.args.path && a.args.path !== "/" ? ` (${String(a.args.path)})` : ""}${a.args.device === "mobile" ? " sur mobile" : ""}`;
    case "image_details": return "Relu une image jointe";
    default: return a.name;
  }
}

function actionLink(a: ChatMessage["actions"][number], root: string): string | null {
  try {
    const r = JSON.parse(a.result) as Record<string, unknown>;
    if (typeof r.spec === "string") return `${root}/spec`;
    if (typeof r.ci === "string") return `${root}/ci/${r.ci}`;
    if (typeof r.deployment === "string") return `${root}/deploy`;
    if (typeof r.release === "string") return `${root}/releases`;
    if (typeof r.scan === "string") return `${root}/security`;
  } catch { /* texte */ }
  if (a.name === "start_task" || a.name === "revise_task" || a.name === "cancel_task") return `${root}/tasks/${String(a.args.task_id ?? "")}`;
  return null;
}

const createdId = (a: ChatMessage["actions"][number]): string | null => {
  if (a.name !== "create_task") return null;
  try { const r = JSON.parse(a.result) as { created?: string }; return r.created ?? null; } catch { return null; }
};

const missionId = (a: ChatMessage["actions"][number]): string | null => {
  if (a.name !== "orchestrate") return null;
  try { const r = JSON.parse(a.result) as { mission?: string }; return r.mission ?? null; } catch { return null; }
};

const screenshotId = (a: ChatMessage["actions"][number]): string | null => {
  if (a.name !== "look_at_preview") return null;
  try { const r = JSON.parse(a.result) as { screenshot?: string }; return r.screenshot ?? null; } catch { return null; }
};

/** Une action qui fait sa propre carte (tâche, mission) plutôt qu'une ligne. */
const carded = (a: ChatMessage["actions"][number]) => !!(createdId(a) || missionId(a));

/** Une version x.y.z plus ancienne qu'une autre. */
const olderThan = (v: string | null | undefined, than: string) => {
  if (!v) return false;
  const a = v.split(".").map(Number), b = than.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
};

const time = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function StudioChat({ app, base: root, team, tasks, selection, onClearSelection, inspecting, onInspect, inspectorReady, previewTaskId, onPreviewTask, className }: {
  app: ClApp; base: string; team: TeamMember[]; tasks: ClTask[];
  selection: Selection | null; onClearSelection: () => void;
  inspecting: boolean; onInspect: (on: boolean) => void; inspectorReady: boolean;
  previewTaskId: string | null; onPreviewTask: (t: ClTask, url: string) => void;
  className?: string;
}) {
  const qc = useQueryClient();
  const briefPending = !!app.settings?.brief && app.status !== "error";
  const { data } = useChat(app.id, briefPending);
  const messages = data?.messages ?? [];
  const live = data?.live ?? null;
  const lead = team.find((m) => m.role === "orchestrator") ?? team.find((m) => m.role === "product") ?? team.find((m) => m.role === "architect") ?? team[0];
  const leadAgent = lead?.agent ? { id: lead.agent.id, name: lead.agent.name, avatar_url: lead.agent.avatar_url } : null;
  const leadName = lead?.agent?.name ?? "Le pilote";
  const [mode, setMode] = useState<ChatMode>("build");
  const [text, setText] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const { data: missionList } = useMissions(app.id);
  const missions = useMemo(() => new Map((missionList ?? []).map((m) => [m.id, m])), [missionList]);
  const assets = data?.assets ?? {};
  const files = useAttachments((f) => uploadClAsset(app.workspace_id, app.id, f));
  const [sentAssets, setSentAssets] = useState<SuiteAsset[]>([]);
  const { data: runs } = useCiRuns(app.id);
  const reduce = useReducedMotion();

  // Seuls les messages arrivés pendant la visite entrent en mouvement.
  const known = useRef<Set<string | number> | null>(null);
  if (known.current === null && data) known.current = new Set(messages.map((m) => m.id));
  const enter = (id: string | number) => {
    if (reduce || !known.current || known.current.has(id)) return false as const;
    return { opacity: 0, y: 10 };
  };

  // Fin d'un tour : tout se rafraîchit (tâches créées, CI, déploiements).
  const wasLive = useRef(false);
  useEffect(() => {
    if (wasLive.current && !live) void qc.invalidateQueries({ queryKey: ["cl"] });
    wasLive.current = !!live;
  }, [live, qc]);

  // Une tâche ou une mission créée pendant le tour : les listes se mettent à jour pour leurs cartes.
  const created = live?.actions.filter((a) => a.name === "create_task" || a.name === "orchestrate").length ?? 0;
  useEffect(() => {
    if (!created) return;
    void qc.invalidateQueries({ queryKey: ["cl", "tasks", app.id] });
    void qc.invalidateQueries({ queryKey: ["cl", "missions", app.id] });
  }, [created, app.id, qc]);

  // Les comptes rendus de l'orchestrateur arrivent entre deux tours : les cartes suivent.
  const updates = messages.filter((m) => m.kind === "update").length;
  useEffect(() => { if (updates) void qc.invalidateQueries({ queryKey: ["cl", "missions", app.id] }); }, [updates, app.id, qc]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, live?.actions.length, sending]);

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
    const attached = files.assets;
    setText("");
    setSending(content || " ");
    setSentAssets(attached);
    files.clear();
    onClearSelection();
    try {
      await cl("POST", `/apps/${app.id}/chat`, { text: content, mode, async: true, asset_ids: ids });
      await qc.invalidateQueries({ queryKey: ["cl", "chat", app.id] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setText(value);
    } finally {
      setSending(null);
      setSentAssets([]);
    }
  }
  const imagesOf = (m: ChatMessage) => (m.asset_ids ?? []).map((id) => assets[id]).filter((a): a is ClAsset => !!a);

  const lastCi = runs?.[0];
  const suggestions = [
    tasks.some((t) => t.status === "review") ? "Qu'est-ce qui attend ma validation ?" : null,
    lastCi?.status === "failed" ? "Pourquoi la dernière CI est rouge ?" : null,
    "Où en est l'application ?",
    "Améliore le design de la page d'accueil",
    "Ajoute des tests sur ce qui a changé",
    "Déploie main en staging",
  ].filter((x): x is string => !!x).slice(0, 4);

  const empty = !messages.length && !live && !sending;
  const ready = app.status === "ready";

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-hide">
        <div className="space-y-6 pb-4 pt-3">
          {/* La demande de l'accueil, avant que l'atelier soit prêt */}
          {empty && briefPending && app.settings?.brief && (
            <>
              <UserBubble content={app.settings.brief} />
              <div className="flex gap-3">
                <AgentFace agent={leadAgent} className="mt-0.5 h-7 w-7" />
                <div className="pt-1 text-[13.5px] text-muted-foreground">
                  <span className="cl-shimmer inline-flex items-center gap-2"><CircleNotchIcon className="h-3.5 w-3.5 animate-spin" />{app.status === "creating" ? `Je prépare l'atelier : ${(app.status_detail ?? "création").toLowerCase()}` : "Je lis votre demande…"}</span>
                </div>
              </div>
            </>
          )}

          {empty && !briefPending && (
            <div className="pt-12 text-center">
              <AgentFace agent={leadAgent} className="h-14 w-14" />
              <p className="mt-4 text-[17px] font-medium tracking-tight">Que construit-on aujourd'hui ?</p>
              <p className="mx-auto mt-1.5 max-w-[34ch] text-[13px] text-muted-foreground">
                {lead ? `${leadName} (${ROLE_LABEL[lead.role].toLowerCase()}) découpe, confie aux agents et vous montre le résultat à droite.` : "L'équipe découpe, code et vous montre le résultat à droite."}
              </p>
              <Stagger className="mx-auto mt-7 grid max-w-sm gap-2 text-left">
                {["Ajoute un annuaire de clients avec recherche et fiches", "Crée une page tarifs avec les trois plans", "Ajoute un tableau de bord avec les chiffres clés", "Envoie un e-mail de bienvenue à l'inscription"].map((s) => (
                  <StaggerItem key={s}>
                    <button disabled={!ready} onClick={() => void send(s)} className="group/s flex w-full items-center gap-2 rounded-xl border border-border/80 px-3.5 py-2.5 text-left text-[13px] transition-colors hover:border-foreground/30 hover:bg-accent/40 disabled:opacity-50">
                      <span className="flex-1">{s}</span><ArrowUpIcon className="h-3.5 w-3.5 shrink-0 rotate-45 text-muted-foreground opacity-0 transition-opacity group-hover/s:opacity-100" />
                    </button>
                  </StaggerItem>
                ))}
              </Stagger>
            </div>
          )}

          {messages.map((m) => (
            <motion.div key={m.id} initial={enter(m.id)} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
              {m.role === "user"
                ? <UserBubble content={m.content} images={imagesOf(m)} />
                : m.kind === "update"
                  ? <UpdateNote m={m} agent={leadAgent} name={leadName} mission={m.mission_id ? missions.get(m.mission_id) : undefined} />
                  : <AssistantMessage m={m} agent={leadAgent} name={leadName} root={root} byId={byId} missions={missions} assets={assets} team={team} previewTaskId={previewTaskId} onPreviewTask={onPreviewTask} />}
            </motion.div>
          ))}

          {sending && !messages.some((m) => m.role === "user" && m.content === sending) && <UserBubble content={sending} images={sentAssets} pending />}

          {(live || sending) && (
            <div className="flex gap-3">
              <AgentFace agent={leadAgent} className="mt-0.5 h-7 w-7" />
              <div className="min-w-0 flex-1 space-y-1.5 pt-0.5 text-[13.5px]">
                <div className="text-[12px] font-medium text-muted-foreground">{leadName}</div>
                {(() => {
                  const segs = segmentsOf(live?.actions ?? [], byId, missions);
                  const tail = segs[segs.length - 1];
                  return (
                    <>
                      {segs.map((g, i) => (
                        <motion.div key={g.kind === "task" ? g.task.id : g.kind === "mission" ? g.mission.id : `g${i}`} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                          {g.kind === "task"
                            ? <TaskCard task={g.task} team={team} base={root} onPreview={onPreviewTask} previewing={previewTaskId === g.task.id} />
                            : g.kind === "mission"
                              ? <MissionCard mission={g.mission} team={team} base={root} />
                              : <ActionGroup actions={g.actions} root={root} live={i === segs.length - 1} />}
                        </motion.div>
                      ))}
                      {(!tail || tail.kind !== "steps") && (
                        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                          <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" />
                          <span className="cl-shimmer">{!tail ? (live?.mode === "chat" ? "Regarde…" : "Réfléchit…") : "Continue…"}</span>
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

      {/* Les suggestions, au-dessus de la saisie */}
      {ready && !live && !sending && (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-2 scrollbar-hide">
          {suggestions.map((s) => (
            <button key={s} onClick={() => void send(s)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-background px-3 py-1 text-[12.5px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground">
              <ChatCircleIcon className="h-3.5 w-3.5" />{s}
            </button>
          ))}
        </div>
      )}

      {/* La saisie */}
      <div className="shrink-0 px-3 pb-3">
        <div {...(ready ? files.dropProps : {})} className="relative rounded-[20px] border border-border bg-background p-2 transition-colors focus-within:border-foreground/30">
          <DropVeil show={files.dragging} />
          {files.input}
          <AttachmentStrip items={files.items} onRemove={files.remove} className="mx-1 mb-1.5" />
          {selection && (
            <div className="mx-1 mb-1.5 flex items-center gap-2 rounded-lg border border-[#6d5bd0]/30 bg-[#6d5bd0]/[0.06] px-2.5 py-1.5 text-[12px]">
              <CursorClickIcon className="h-3.5 w-3.5 shrink-0 text-[#6d5bd0]" />
              <span className="min-w-0 flex-1 truncate"><span className="font-mono">&lt;{selection.tag}&gt;</span> {selection.text ? `« ${selection.text} »` : ""} <span className="text-muted-foreground">sur {selection.path}</span></span>
              <button onClick={onClearSelection} aria-label="Retirer l'élément" className="text-muted-foreground hover:text-foreground"><XIcon className="h-3.5 w-3.5" /></button>
            </div>
          )}
          <textarea
            ref={input}
            rows={1}
            value={text}
            disabled={!ready}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
            onPaste={files.onPaste}
            placeholder={!ready ? "L'atelier se prépare…" : selection ? "Que faut-il changer sur cet élément ?" : files.items.length ? "Que faut-il en faire ?" : `Demandez à ${leadName}…`}
            className="max-h-[220px] min-h-[44px] w-full resize-none bg-transparent px-2.5 py-2 text-[14px] outline-none scrollbar-hide placeholder:text-muted-foreground/80"
          />
          <div className="flex items-center gap-1.5 px-1">
            <AttachButton onClick={files.pick} disabled={!ready} label="Joindre une maquette ou une capture" />
            <Tooltip>
              {/* Un bouton désactivé ne reçoit pas le survol : l'infobulle s'accroche à son enveloppe. */}
              <TooltipTrigger asChild>
                <span tabIndex={inspectorReady ? -1 : 0} className="inline-flex">
                  <button
                    onClick={() => onInspect(!inspecting)} disabled={!inspectorReady} aria-pressed={inspecting}
                    className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors disabled:pointer-events-none disabled:opacity-40",
                      inspecting ? "border-[#6d5bd0]/50 bg-[#6d5bd0]/10 text-[#6d5bd0]" : "border-border text-muted-foreground hover:text-foreground")}
                  >
                    <CursorClickIcon className="h-4 w-4" />Sélectionner
                  </button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{inspectorReady ? "Cliquez un élément de l'aperçu pour le citer" : olderThan(app.template_version, "1.2.0") ? `Demande Cyber Base 1.2.0 (l'application est en ${app.template_version}) : Réglages › mettre à jour le template` : "Disponible quand l'aperçu a chargé"}</TooltipContent>
            </Tooltip>
            <div className="flex-1" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="inline-flex h-8 items-center gap-1 rounded-full border border-border px-3 text-[12.5px] font-medium hover:bg-accent">
                  {MODES.find((m) => m.value === mode)!.label}<CaretDownIcon className="h-3 w-3" />
                </button>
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
            <button onClick={() => void send(text)} disabled={(!text.trim() && !files.ids.length) || files.busy || !!sending || !!live || !ready} aria-label="Envoyer"
              className="grid h-8 w-8 place-items-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-25">
              <ArrowUpIcon weight="bold" className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function UserBubble({ content, pending, images = [] }: { content: string; pending?: boolean; images?: SuiteAsset[] }) {
  const { text, sel } = splitSelection(content);
  const blank = !text.trim() || (images.length > 0 && text.trim() === "Voici des images.");
  return (
    <div className="flex flex-col items-end gap-1.5">
      <ImageGrid assets={images} base={clBase()} align="end" className={cn("max-w-[85%]", pending && "opacity-70")} />
      {sel && (
        <span className="inline-flex max-w-[85%] items-center gap-1.5 truncate rounded-full border border-[#6d5bd0]/30 px-2.5 py-0.5 text-[11.5px] text-muted-foreground">
          <CursorClickIcon className="h-3 w-3 shrink-0 text-[#6d5bd0]" /><span className="font-mono">&lt;{sel.tag}&gt;</span>{sel.text && <span className="truncate">« {sel.text} »</span>}<span>· {sel.path}</span>
        </span>
      )}
      {!blank && <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-[20px] bg-muted px-4 py-2.5 text-[14px] leading-relaxed", pending && "opacity-70")}>{text}</div>}
    </div>
  );
}

type Action = ChatMessage["actions"][number];
type Segment = { kind: "steps"; actions: Action[] } | { kind: "task"; task: ClTask } | { kind: "mission"; mission: Mission };

/** Le tour en morceaux : les étapes d'affilée se regroupent, une tâche ou une mission créée fait sa carte. */
function segmentsOf(actions: Action[], byId: Map<string, ClTask>, missions: Map<string, Mission>): Segment[] {
  const out: Segment[] = [];
  for (const a of actions) {
    const id = createdId(a);
    const t = id ? byId.get(id) : undefined;
    if (t) { out.push({ kind: "task", task: t }); continue; }
    const mid = missionId(a);
    const m = mid ? missions.get(mid) : undefined;
    if (m) { out.push({ kind: "mission", mission: m }); continue; }
    const last = out[out.length - 1];
    if (last?.kind === "steps") last.actions.push(a);
    else out.push({ kind: "steps", actions: [a] });
  }
  return out;
}

const READS = new Set(["read_file"]);
const BROWSE = new Set(["list_files"]);
const LOOKS = new Set(["app_overview", "list_tasks", "get_task", "observability", "env_logs", "query_database", "missions", "image_details"]);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Une phrase pour tout un groupe : « 4 fichiers lus, 2 dossiers parcourus, annulé une tâche ». */
function summaryOf(actions: Action[]): string {
  const count = (set: Set<string>) => actions.filter((a) => set.has(a.name)).length;
  const parts: string[] = [];
  const r = count(READS), b = count(BROWSE), l = count(LOOKS);
  if (r) parts.push(plural(r, "fichier lu", "fichiers lus"));
  if (b) parts.push(plural(b, "dossier parcouru", "dossiers parcourus"));
  if (l) parts.push(plural(l, "vérification", "vérifications"));
  const acts = [...new Set(actions.filter((a) => !READS.has(a.name) && !BROWSE.has(a.name) && !LOOKS.has(a.name)).map((a) => actionLine(a).toLowerCase()))];
  parts.push(...acts);
  const s = parts.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Les étapes de l'agent, repliées en une ligne ; en direct, seule l'étape en cours se lit. */
function ActionGroup({ actions, root, live }: { actions: Action[]; root: string; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  if (!actions.length) return null;
  if (actions.length === 1 && !live) return <ActionLine a={actions[0]!} root={root} />;
  const failed = actions.filter((a) => a.result.startsWith("ERROR")).length;
  const last = actions[actions.length - 1]!;
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} className="group/g flex max-w-full items-center gap-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground">
        {live ? <CircleNotchIcon className="h-3.5 w-3.5 shrink-0 animate-spin" /> : failed ? <XIcon className="h-3.5 w-3.5 shrink-0 text-red-600" /> : <CheckIcon className="h-3.5 w-3.5 shrink-0" />}
        <span className={cn("min-w-0 truncate", live && "cl-shimmer")}>{live ? `${actionLine(last)}…` : summaryOf(actions)}</span>
        <span className="shrink-0 text-muted-foreground/60">· {plural(actions.length, "étape", "étapes")}{failed ? `, ${failed} en échec` : ""}</span>
        <CaretRightIcon className={cn("h-3 w-3 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="steps" className="overflow-hidden"
            initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="ml-[7px] mt-1 space-y-0.5 border-l border-border/70 pl-3">
              {actions.map((a, i) => <ActionLine key={i} a={a} root={root} />)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ActionLine({ a, root }: { a: ChatMessage["actions"][number]; root: string }) {
  const failed = a.result.startsWith("ERROR");
  const link = failed ? null : actionLink(a, root);
  const label = actionLine(a);
  const body = (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 truncate text-[13px]", failed ? "text-red-700 dark:text-red-400" : "text-muted-foreground")} title={a.result.slice(0, 400)}>
      {failed ? <XIcon className="h-3.5 w-3.5 shrink-0" /> : <CheckIcon className="h-3.5 w-3.5 shrink-0" />}
      <span className="truncate">{label}{failed ? " : échec" : ""}</span>
    </span>
  );
  return <div>{link ? <Link to={link} className="hover:text-foreground [&_span]:hover:text-foreground">{body}</Link> : body}</div>;
}

function AssistantMessage({ m, agent, name, root, byId, missions, assets, team, previewTaskId, onPreviewTask }: {
  m: ChatMessage; agent: { id: string; name: string; avatar_url: string | null | undefined } | null; name: string; root: string;
  byId: Map<string, ClTask>; missions: Map<string, Mission>; assets: Record<string, ClAsset>; team: TeamMember[]; previewTaskId: string | null; onPreviewTask: (t: ClTask, url: string) => void;
}) {
  const created = m.actions.map(createdId).filter((x): x is string => !!x);
  const launched = m.actions.map(missionId).filter((x): x is string => !!x);
  const shots = m.actions.map(screenshotId).map((id) => (id ? assets[id] : undefined)).filter((a): a is ClAsset => !!a);
  const others = m.actions.filter((a) => !carded(a));
  return (
    <div className="group flex gap-3">
      <AgentFace agent={agent} className="mt-0.5 h-7 w-7" />
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-muted-foreground">{name}</div>
        {others.length > 0 && <div className="mt-1.5"><ActionGroup actions={others} root={root} /></div>}
        {shots.length > 0 && <ImageGrid assets={shots} base={clBase()} className="mt-2" />}
        <div className="prose prose-sm mt-1.5 max-w-none text-[14px] leading-relaxed dark:prose-invert"><AgentMarkdown content={m.content} /></div>
        {launched.length > 0 && (
          <div className="mt-3 space-y-2.5">
            {launched.map((id) => { const ms = missions.get(id); return ms ? <MissionCard key={id} mission={ms} team={team} base={root} /> : null; })}
          </div>
        )}
        {created.length > 0 && (
          <div className="mt-3 space-y-2.5">
            {created.map((id) => {
              const t = byId.get(id);
              return t ? <TaskCard key={id} task={t} team={team} base={root} onPreview={onPreviewTask} previewing={previewTaskId === id} /> : null;
            })}
          </div>
        )}
        <div className="mt-2 flex items-center gap-3 text-[11.5px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
          <button onClick={() => { void navigator.clipboard.writeText(m.content); toast.success("Copié"); }} className="inline-flex items-center gap-1 hover:text-foreground"><CopyIcon className="h-3.5 w-3.5" />Copier</button>
          <span>{time(m.created_at)}</span>
        </div>
      </div>
    </div>
  );
}

/** Un compte rendu de l'orchestrateur, entre deux échanges : court, sans bulle. */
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

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightIcon, ArrowUpIcon, BriefcaseIcon, CaretDownIcon, CheckIcon, ImageIcon, MagnifyingGlassIcon, MicrophoneIcon, PlusIcon, StorefrontIcon,
  UsersThreeIcon, WarningIcon, WrenchIcon, XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { cl, ROLE_LABEL, uploadClAsset, useApps, useInbox, useStatus, ago, shortSha, type ClApp, type Role, type Template } from "./api";
import { AttachmentStrip, DropVeil, useAttachments } from "@/features/suite/attachments";
import { area, field, Status, useAction } from "./ui";
import { Enter, Glide, Stagger, StaggerItem } from "./motion";

// L'accueil de Cyberlogie : une invite (« Prêt à créer ? »). On décrit le
// logiciel, l'application naît du template, l'équipe d'agents est proposée,
// la demande part au pilote et l'on arrive dans le Studio. Dessous : les
// applications (vignettes vivantes), ce qui attend une décision, les templates.

interface AgentOption { id: string; name: string; description: string | null; avatar_emoji: string | null; avatar_url?: string | null }

const IDEAS: Array<{ label: string; icon: typeof BriefcaseIcon; brief: string }> = [
  { label: "Un CRM", icon: BriefcaseIcon, brief: "Un CRM pour les cabinets d'architectes : contacts, projets, devis et relances, avec un tableau de bord des affaires en cours." },
  { label: "Un portail client", icon: UsersThreeIcon, brief: "Un portail client pour une agence : chaque client voit ses projets, dépose ses fichiers, valide les livrables et paie ses factures." },
  { label: "Une marketplace", icon: StorefrontIcon, brief: "Une marketplace de vins naturels : les domaines publient leurs cuvées, les acheteurs commandent, paiement et suivi des commandes." },
  { label: "Un outil interne", icon: WrenchIcon, brief: "Un outil interne de gestion des congés : demandes, validation par le manager, calendrier d'équipe et export pour la paie." },
];

const PLACEHOLDERS = [
  "Demandez à Cyberlogie de créer un CRM pour…",
  "Demandez à Cyberlogie de créer un portail client pour…",
  "Demandez à Cyberlogie de créer un outil de réservation pour…",
];

const STOP = new Set(["crée", "créer", "cree", "creer", "fais", "faire", "construis", "construire", "développe", "développer", "developpe", "je", "veux", "voudrais", "aimerais", "un", "une", "des", "le", "la", "les", "de", "du", "mon", "ma", "mes", "application", "app", "logiciel", "saas", "site", "plateforme", "simple", "petit", "petite", "nouvelle", "nouveau", "moi", "nous", "notre", "web"]);
const BREAK = new Set(["pour", "avec", "qui", "afin", "où", "dont", "permettant", "permet"]);

/** L'équipe proposée : un orchestrateur qui découpe et suit, un full-stack, un relecteur. */
const DEFAULT_ROLES: Role[] = ["orchestrator", "fullstack", "reviewer"];

/** Un nom tiré de la demande : un nom cité, sinon les premiers mots qui comptent. */
export function nameFrom(brief: string): string {
  const quoted = brief.match(/[«"“]\s*([^»"”]{2,40}?)\s*[»"”]/);
  if (quoted) return quoted[1]!.trim();
  const called = brief.match(/(?:appel[ée]e?|nomm[ée]e?)\s+([\p{Lu}][\p{L}\d-]*(?:\s+[\p{Lu}][\p{L}\d-]*)?)/u);
  if (called) return called[1]!;
  const kept: string[] = [];
  for (const w of brief.replace(/[^\p{L}\p{N}\s'-]/gu, " ").split(/\s+/).filter(Boolean)) {
    const lw = w.toLowerCase().replace(/^(l|d)'/, "");
    if (BREAK.has(lw) && kept.length) break;
    if (STOP.has(lw) || BREAK.has(lw) || lw.length < 2) continue;
    kept.push(w.replace(/^(l|d)'/i, ""));
    if (kept.length === 3) break;
  }
  const s = kept.join(" ") || "Nouvelle application";
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 60);
}

export function AppsHome({ workspaceId, root }: { workspaceId: string; root: string }) {
  const [params, setParams] = useSearchParams();
  const { data: apps, isLoading } = useApps(workspaceId);
  const { data: inbox } = useInbox(workspaceId);
  const { data: status } = useStatus();
  const { user } = useAuth();
  const meta = (user?.user_metadata ?? {}) as { first_name?: string; full_name?: string; name?: string };
  const first = (meta.first_name || meta.full_name?.split(" ")[0] || meta.name?.split(" ")[0] || "").trim();
  const [advanced, setAdvanced] = useState<string | null>(params.get("new") === "1" ? "" : null);
  const [tab, setTab] = useState<"apps" | "inbox" | "templates">(() => (params.get("tab") === "inbox" ? "inbox" : params.get("tab") === "templates" ? "templates" : "apps"));
  useEffect(() => { const t = params.get("tab"); if (t === "inbox" || t === "templates" || t === "apps") setTab(t); }, [params]);
  const [q, setQ] = useState("");
  const prompt = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [template, setTemplate] = useState("cyber-base");
  const inboxCount = inbox ? inbox.tasks.length + inbox.deployments.length + inbox.specs.length : 0;

  useEffect(() => { if (params.get("new") === "1") { setAdvanced(""); setParams({}, { replace: true }); } }, [params, setParams]);
  useEffect(() => { if (params.get("focus") === "1") { prompt.current?.focus(); setParams({}, { replace: true }); } }, [params, setParams]);

  // Une idée choisie s'écrit dans l'invite, comme tapée.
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

  const list = (apps ?? []).filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()) || (a.description ?? "").toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="min-h-full">
      {/* ── L'invite ── */}
      <section className="lv-hero relative flex min-h-[78vh] flex-col items-center justify-center overflow-hidden px-6 pb-36 pt-20 text-white">
        <Enter><AgentsPill workspaceId={workspaceId} stopped={status ? !status.harness : false} /></Enter>
        <Enter delay={0.06}><h1 className="mt-6 text-center text-[34px] font-semibold tracking-tight md:text-[42px]">{first ? `Prêt à créer, ${first} ?` : "Prêt à créer ?"}</h1></Enter>
        <Enter delay={0.12} className="flex w-full justify-center">
          <Prompt workspaceId={workspaceId} root={root} inputRef={prompt} text={text} setText={(t) => { if (typing.current) { window.clearInterval(typing.current); typing.current = null; } setText(t); }} template={template} onAdvanced={(t) => setAdvanced(t)} />
        </Enter>
        <Stagger className="mt-5 flex flex-wrap justify-center gap-2">
          {IDEAS.map((i) => (
            <StaggerItem key={i.label}>
              <button onClick={() => typeIn(i.brief)}
                className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-[#161616]/55 px-3.5 py-1.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-200 hover:-translate-y-0.5 hover:bg-[#161616]/75">
                <i.icon className="h-4 w-4" />{i.label}
              </button>
            </StaggerItem>
          ))}
        </Stagger>
      </section>

      {/* ── Les applications ── */}
      <section className="relative z-[1] mx-3 -mt-24 rounded-t-[28px] border border-b-0 border-border/60 bg-background px-5 pb-10 pt-5 md:mx-6 md:px-7">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border border-border/80 p-1">
            <div className="relative">
              <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setTab("apps"); }} placeholder="Rechercher" className="h-8 w-40 rounded-full bg-transparent pl-8 pr-2 text-[13px] outline-none" />
            </div>
            {([["apps", "Mes applications"], ["inbox", inboxCount ? `À décider ${inboxCount}` : "À décider"], ["templates", "Templates"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={cn("relative isolate h-8 rounded-full px-3.5 text-[13px] transition-colors", tab === k ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {tab === k && <Glide id="cl-home-tab" className="rounded-full bg-accent" />}{label}
              </button>
            ))}
          </div>
          <button onClick={() => setAdvanced("")} className="ml-auto inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground">
            Création détaillée<ArrowRightIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        <Enter id={tab} className="mt-5">
          {tab === "apps" && (isLoading ? null : !list.length ? (
            <div className="rounded-2xl border border-dashed border-border/80 px-6 py-12 text-center text-[13px] text-muted-foreground">
              {q ? "Aucune application ne correspond." : "Aucune application pour l'instant. Décrivez la première ci-dessus : elle part du template Cyber Base (comptes, organisations, paiements, API)."}
            </div>
          ) : (
            <Stagger className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {list.map((a, i) => <StaggerItem key={a.id}><AppCard app={a} root={root} live={i < 8} /></StaggerItem>)}
            </Stagger>
          ))}
          {tab === "inbox" && <InboxList workspaceId={workspaceId} root={root} />}
          {tab === "templates" && <Templates onUse={(id) => { setTemplate(id); window.scrollTo({ top: 0, behavior: "smooth" }); prompt.current?.focus(); toast.success("Template choisi : décrivez votre logiciel"); }} current={template} />}
        </Enter>
      </section>

      <Dialog open={advanced !== null} onOpenChange={(o) => { if (!o) setAdvanced(null); }}>
        <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto scrollbar-hide">
          <DialogHeader><DialogTitle>Nouvelle application</DialogTitle></DialogHeader>
          {advanced !== null && <NewApp workspaceId={workspaceId} root={root} onClose={() => setAdvanced(null)} initial={advanced} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AgentsPill({ workspaceId, stopped }: { workspaceId: string; stopped: boolean }) {
  const { data: agents } = useQuery({ queryKey: ["cl", "agents", workspaceId], queryFn: () => cl<{ agents: AgentOption[] }>("GET", `/agents?workspace_id=${workspaceId}`).then((r) => r.agents) });
  if (stopped) {
    return <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-[#161616]/60 px-4 py-2 text-[13.5px] font-medium"><WarningIcon className="h-4 w-4 text-amber-300" />Moteur d'agents arrêté : les demandes attendront</span>;
  }
  if (!agents?.length) return null;
  return (
    <span className="inline-flex items-center gap-2.5 rounded-full border border-white/25 bg-[#161616]/60 py-1.5 pl-1.5 pr-4 text-[13.5px] font-medium">
      <span className="flex -space-x-2">
        {agents.slice(0, 3).map((a) => (
          <span key={a.id} className="grid h-7 w-7 place-items-center overflow-hidden rounded-full border-2 border-[#2a2c33] bg-white text-[13px]">
            {a.avatar_url ? <img src={a.avatar_url} alt="" className="h-full w-full object-cover" /> : (a.avatar_emoji ?? a.name.slice(0, 1))}
          </span>
        ))}
      </span>
      {agents.length} agent{agents.length > 1 ? "s" : ""} de Cyberpo prêt{agents.length > 1 ? "s" : ""} à construire
    </span>
  );
}

function Prompt({ workspaceId, root, inputRef, text, setText, template, onAdvanced }: {
  workspaceId: string; root: string; inputRef: React.RefObject<HTMLTextAreaElement | null>; text: string; setText: (s: string) => void; template: string; onAdvanced: (t: string) => void;
}) {
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const [mode, setMode] = useState<"build" | "plan">("build");
  const [ph, setPh] = useState(0);
  const { data: agents } = useQuery({ queryKey: ["cl", "agents", workspaceId], queryFn: () => cl<{ agents: AgentOption[] }>("GET", `/agents?workspace_id=${workspaceId}`).then((r) => r.agents) });
  useEffect(() => { const t = setInterval(() => setPh((p) => (p + 1) % PLACEHOLDERS.length), 4000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text, inputRef]);
  const [listening, setListening] = useState(false);
  const Rec = typeof window === "undefined" ? undefined : ((window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition);
  const rec = useRef<SpeechRec | null>(null);

  const team = useMemo(() => {
    if (!agents?.length) return [];
    return DEFAULT_ROLES.map((role, i) => ({ agent_id: agents[Math.min(i, agents.length - 1)]!.id, role }));
  }, [agents]);
  const files = useAttachments((f) => uploadClAsset(workspaceId, null, f));

  async function create() {
    const typed = text.trim();
    if ((!typed && !files.ids.length) || busy || files.busy) return;
    const brief = typed || "Construis l'application montrée sur ces images.";
    const r = await act("create", () => cl<{ app: ClApp }>("POST", "/apps", {
      workspace_id: workspaceId, name: typed ? nameFrom(typed) : "Nouvelle application", description: brief.slice(0, 300), template, formula: "cloud", agents: team, brief, brief_mode: mode,
      brief_assets: files.ids,
    }));
    if (r) navigate(`${root}/${r.app.id}/studio`);
  }

  function dictate() {
    if (listening) { rec.current?.stop(); return; }
    if (!Rec) return;
    const r = new Rec();
    r.lang = "fr-FR"; r.continuous = true; r.interimResults = false;
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) setText(`${text ? `${text.trimEnd()} ` : ""}${e.results[i]![0].transcript.trim()}`); };
    r.onend = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  }

  return (
    <div {...files.dropProps} className="relative mt-8 w-full max-w-[760px] rounded-[28px] border border-white/10 bg-[#161616] p-3 text-white shadow-[0_8px_30px_rgba(0,0,0,0.18)]">
      <DropVeil show={files.dragging}>Déposez une maquette, un croquis ou une capture</DropVeil>
      {files.input}
      <AttachmentStrip items={files.items} onRemove={files.remove} className="px-2 pb-1 pt-1" />
      <textarea
        ref={inputRef}
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void create(); } }}
        onPaste={files.onPaste}
        placeholder={files.items.length ? "Décrivez ce qu'il faut construire à partir de ces images" : PLACEHOLDERS[ph]}
        className="max-h-[240px] min-h-[56px] w-full resize-none bg-transparent px-3 pt-2 text-[16px] leading-relaxed text-white outline-none placeholder:text-white/45 scrollbar-hide"
      />
      <div className="mt-1 flex items-center gap-2 px-1">
        <button onClick={() => onAdvanced(text)} aria-label="Création détaillée (nom, template, équipe, formule)" title="Création détaillée"
          className="grid h-9 w-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"><PlusIcon className="h-5 w-5" /></button>
        <button onClick={files.pick} aria-label="Joindre une maquette ou une capture" title="Joindre une maquette ou une capture"
          className="grid h-9 w-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"><ImageIcon className="h-5 w-5" /></button>
        {template !== "cyber-base" && <span className="rounded-full bg-white/10 px-2.5 py-1 text-[12px] text-white/80">{template}</span>}
        <div className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium text-white/90 hover:bg-white/10">{mode === "build" ? "Construire" : "Planifier"}<CaretDownIcon className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            {([["build", "Construire", "L'équipe se met au travail tout de suite."], ["plan", "Planifier", "Une spec découpée en tâches, à valider d'abord."]] as const).map(([v, l, h]) => (
              <DropdownMenuItem key={v} onClick={() => setMode(v)} className="items-start gap-2 py-2">
                <CheckIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", mode === v ? "opacity-100" : "opacity-0")} />
                <div><div className="text-[13px] font-medium">{l}</div><div className="text-[12px] text-muted-foreground">{h}</div></div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {Rec && (
          <button onClick={dictate} aria-label={listening ? "Arrêter la dictée" : "Dicter"} className={cn("grid h-9 w-9 place-items-center rounded-full transition-colors hover:bg-white/10", listening ? "animate-pulse text-red-300" : "text-white/80")}>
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

interface SpeechRec { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null }

/** Une couleur douce et stable par application (couverture quand l'aperçu dort). */
function hueOf(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

function AppCard({ app, root, live }: { app: ClApp; root: string; live: boolean }) {
  const preview = (app.environments ?? []).find((e) => e.kind === "preview" && e.status === "running" && e.url);
  const review = app.tasks?.review ?? 0;
  const active = (app.tasks?.running ?? 0) + (app.tasks?.queued ?? 0) + (app.tasks?.checking ?? 0);
  const h = hueOf(app.slug);
  return (
    <Link to={`${root}/${app.id}/studio`} className="group block">
      <div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-border/70 bg-muted transition-[border-color,transform,box-shadow] duration-300 group-hover:-translate-y-1 group-hover:border-foreground/25 group-hover:shadow-[0_12px_28px_-18px_rgba(0,0,0,0.45)]">
        {preview && live ? (
          <iframe src={preview.url!} title={app.name} loading="lazy" tabIndex={-1} aria-hidden
            className="pointer-events-none absolute left-0 top-0 h-[400%] w-[400%] origin-top-left scale-[0.25] border-0 bg-white" />
        ) : (
          <div className="absolute inset-0 grid place-items-center" style={{ background: `linear-gradient(135deg, hsl(${h} 45% 88%), hsl(${(h + 40) % 360} 50% 78%))` }}>
            <span className="text-[40px] font-semibold tracking-tight transition-transform duration-500 group-hover:scale-110" style={{ color: `hsl(${h} 30% 30%)` }}>{app.name.slice(0, 1).toUpperCase()}</span>
          </div>
        )}
        {app.status !== "ready" && <span className="absolute left-2 top-2"><Status value={app.status} /></span>}
        {(active > 0 || review > 0) && (
          <span className="absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-background/95 px-2.5 py-0.5 text-[11.5px] font-medium">
            {active > 0 && <><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />{active} en cours</>}
            {review > 0 && <span className="text-amber-700 dark:text-amber-400">{active > 0 ? " · " : ""}{review} à valider</span>}
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-start gap-2.5 px-0.5">
        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold" style={{ background: `hsl(${h} 45% 88%)`, color: `hsl(${h} 30% 30%)` }}>{app.name.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-medium">{app.name}</div>
          <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted-foreground">
            {(app.environments ?? []).filter((e) => e.kind !== "preview").map((e) => (
              <span key={e.kind} className="inline-flex items-center gap-1"><span className={cn("h-1.5 w-1.5 rounded-full", e.status === "running" ? "bg-emerald-500" : e.status === "failed" ? "bg-red-500" : "bg-muted-foreground/40")} />{e.kind}</span>
            ))}
            <span className="ml-auto">{ago(app.created_at)}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}

/** Ce qui attend une décision, toutes applications confondues. */
function InboxList({ workspaceId, root }: { workspaceId: string; root: string }) {
  const { data } = useInbox(workspaceId);
  if (!data) return null;
  const items = [
    ...data.tasks.map((t) => ({
      key: `t${t.id}`, to: `${root}/${t.app_id}/studio`, app: t.app_name, at: t.finished_at, title: t.title,
      what: ["tâche à valider", t.ai_review ? (t.ai_review.verdict === "approve" ? "relecture favorable" : "relecture avec réserves") : null, (t.destructive_migrations ?? []).length ? "migration destructive" : null, t.locked_violations.length ? "noyau touché" : null].filter(Boolean).join(" · "),
      danger: (t.destructive_migrations ?? []).length > 0,
    })),
    ...data.deployments.map((d) => ({
      key: `d${d.id}`, to: `${root}/${d.app_id}/deploy`, app: d.app_name, at: d.created_at, title: `${shortSha(d.sha)} vers ${d.env?.name ?? "production"}`,
      what: ["déploiement à valider", (d.destructive ?? []).length ? "migration destructive" : null].filter(Boolean).join(" · "), danger: (d.destructive ?? []).length > 0,
    })),
    ...data.specs.map((sp) => ({ key: `s${sp.id}`, to: `${root}/${sp.app_id}/spec`, app: sp.app_name, at: sp.created_at, title: sp.brief, what: "spec à valider", danger: false })),
  ].sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  if (!items.length) return <div className="rounded-2xl border border-dashed border-border/80 px-6 py-12 text-center text-[13px] text-muted-foreground">Rien n'attend de décision.</div>;
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
      {items.map((i) => (
        <li key={i.key}>
          <Link to={i.to} className="flex items-center gap-3 px-4 py-3 text-[13px] hover:bg-accent/40">
            <span className="w-36 shrink-0 truncate text-[12px] text-muted-foreground">{i.app}</span>
            <span className="min-w-0 flex-1 truncate">{i.title}</span>
            <span className={i.danger ? "text-[12px] text-red-700 dark:text-red-400" : "text-[12px] text-muted-foreground"}>{i.what}</span>
            <span className="w-20 shrink-0 text-right text-[12px] text-muted-foreground">{ago(i.at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Templates({ onUse, current }: { onUse: (id: string) => void; current: string }) {
  const { data: templates } = useQuery({ queryKey: ["cl", "templates"], queryFn: () => cl<{ templates: Template[] }>("GET", "/templates").then((r) => r.templates) });
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {(templates ?? []).map((t) => (
        <div key={t.id} className={cn("rounded-xl border p-4", current === t.id ? "border-foreground/40" : "border-border/70")}>
          <div className="flex items-baseline gap-2"><span className="text-[14.5px] font-medium">{t.name}</span><span className="font-mono text-[11.5px] text-muted-foreground">v{t.version}</span></div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">{t.framework ?? ""}</div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{t.description}</p>
          <Button size="sm" variant={current === t.id ? "default" : "outline"} className="mt-3" onClick={() => onUse(t.id)}>{current === t.id ? "Choisi" : "Partir de ce template"}</Button>
        </div>
      ))}
    </div>
  );
}

function NewApp({ workspaceId, root, onClose, initial }: { workspaceId: string; root: string; onClose: () => void; initial?: string }) {
  const navigate = useNavigate();
  const { act, busy } = useAction();
  const [name, setName] = useState("");
  const [description, setDescription] = useState(initial ?? "");
  const [template, setTemplate] = useState("cyber-base");
  const [formula, setFormula] = useState<"cloud" | "self_hosted">("cloud");
  const [team, setTeam] = useState<Array<{ agent_id: string; role: Role }>>([]);
  const { data: templates } = useQuery({ queryKey: ["cl", "templates"], queryFn: () => cl<{ templates: Template[] }>("GET", "/templates").then((r) => r.templates) });
  const { data: agents } = useQuery({ queryKey: ["cl", "agents", workspaceId], queryFn: () => cl<{ agents: AgentOption[] }>("GET", `/agents?workspace_id=${workspaceId}`).then((r) => r.agents) });

  async function create() {
    const r = await act("create", () => cl<{ app: ClApp }>("POST", "/apps", { workspace_id: workspaceId, name, description, template, formula, agents: team, brief: description.trim() || undefined }));
    if (r) navigate(`${root}/${r.app.id}/studio`);
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <label className="block"><span className="mb-1 block text-[12.5px] font-medium">Nom</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Mon CRM" autoFocus /></label>
        <label className="block"><span className="mb-1 block text-[12.5px] font-medium">Ce que fait le logiciel</span><textarea className={area} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Un CRM pour les cabinets d'architectes : contacts, projets, devis." /></label>
      </div>

      <div>
        <div className="mb-2 text-[12.5px] font-medium">Template</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {(templates ?? []).map((t) => (
            <button key={t.id} onClick={() => setTemplate(t.id)} className={`rounded-xl border p-3 text-left transition-colors ${template === t.id ? "border-foreground/40 bg-accent" : "border-border hover:border-foreground/20"}`}>
              <div className="text-[13.5px] font-medium">{t.name}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{t.framework ?? ""} · v{t.version}</div>
              <div className="mt-1 text-[12px] text-muted-foreground">{t.description}</div>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 text-[12.5px] font-medium">Équipe</div>
        <p className="mb-2 text-[12.5px] text-muted-foreground">Des agents de Cyberpo, chacun avec un rôle. Vous pourrez la changer ensuite.</p>
        <div className="space-y-2">
          {team.map((m, i) => (
            <div key={i} className="flex gap-2">
              <select className={field} value={m.agent_id} onChange={(e) => setTeam(team.map((x, j) => j === i ? { ...x, agent_id: e.target.value } : x))}>
                {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.avatar_emoji ?? ""} {a.name}</option>)}
              </select>
              <select className={`${field} w-44`} value={m.role} onChange={(e) => setTeam(team.map((x, j) => j === i ? { ...x, role: e.target.value as Role } : x))}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
              <Button variant="ghost" size="icon" onClick={() => setTeam(team.filter((_, j) => j !== i))} aria-label="Retirer"><XIcon className="h-4 w-4" /></Button>
            </div>
          ))}
          {agents && agents.length > 0 ? (
            <div className="flex gap-2">
              {team.length === 0 && (
                <Button variant="outline" size="sm" onClick={() => {
                  setTeam(DEFAULT_ROLES.map((role, i) => ({ agent_id: agents[Math.min(i, agents.length - 1)].id, role })));
                }}>Proposer une équipe</Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setTeam([...team, { agent_id: agents[0].id, role: team.length === 0 ? "fullstack" : "qa" }])}><PlusIcon className="h-3.5 w-3.5" />Ajouter un agent</Button>
            </div>
          ) : agents ? <p className="text-[12.5px] text-muted-foreground">Aucun agent dans cet espace : créez-en dans Cyberpo.</p> : null}
          <p className="text-[12px] text-muted-foreground">Produit : le Pilote et les specs. Full-stack : les tâches. Relecture : l'avis avant votre validation.</p>
        </div>
      </div>

      <div>
        <div className="mb-2 text-[12.5px] font-medium">Formule</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {([["cloud", "Cyber Cloud", "Hébergée et opérée par nous (OVH)."], ["self_hosted", "Chez vous", "Déployée dans votre infrastructure (Kubernetes ou Docker)."]] as const).map(([v, t, d]) => (
            <button key={v} onClick={() => setFormula(v)} className={`rounded-xl border p-3 text-left transition-colors ${formula === v ? "border-foreground/40 bg-accent" : "border-border hover:border-foreground/20"}`}>
              <div className="text-[13.5px] font-medium">{t}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{d}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <Button onClick={create} disabled={!name.trim() || busy === "create"}>{busy === "create" ? "Création…" : "Créer l'application"}</Button>
        <Button variant="ghost" onClick={onClose}>Annuler</Button>
      </div>
    </div>
  );
}

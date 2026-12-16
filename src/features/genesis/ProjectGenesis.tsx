import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ORGS_ALL, projectsAll } from "@/features/orgs/landing";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRightIcon, ArrowUpIcon, CheckCircleIcon, CircleNotchIcon, ClockIcon, CubeIcon, DesktopTowerIcon,
  MinusCircleIcon, PlugsConnectedIcon, SparkleIcon, StackIcon, WarningCircleIcon,
} from "@phosphor-icons/react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { AgentIdentity } from "@/components/AgentIdentity";
import { Monogram, SelectionTopBar } from "@/features/orgs/chrome";
import { describeCron } from "@/features/teamz/api";
import {
  buildGenesis, planGenesis, type Answer, type BuildResult, type GenesisPlan, type StepKey, type StepStatus,
} from "./api";
import { SwarmBackdrop } from "@/components/swarm/SwarmField";

/**
 * Créer un projet d'une phrase (refonte du 24/11/2026). La personne décrit ce
 * que le projet doit accomplir ; l'assistant compose l'équipe d'agents, ses
 * lots, sa machine, ses routines et sa première mission, et les montre se
 * mettre en place. Il décide à sa place tout ce qui a une réponse
 * raisonnable : ses hypothèses sont affichées, ses rares questions ont déjà
 * une réponse retenue. La personne valide, ou corrige d'une phrase.
 */

const EXAMPLES = [
  "Une équipe qui répond aux tickets du support en moins d'une heure et me fait un point chaque vendredi",
  "Surveiller nos concurrents et publier une note de veille chaque lundi matin",
  "Qualifier les leads entrants de HubSpot et préparer les relances commerciales",
  "Maintenir notre application web : corriger les bugs remontés et ouvrir les pull requests",
];

type Phase = "brief" | "planning" | "review" | "building" | "done";
interface Message { id: number; role: "user" | "assistant"; body: ReactNode }

const STEPS: Array<{ key: StepKey; label: string }> = [
  { key: "project", label: "Projet" },
  { key: "service", label: "Espace de travail" },
  { key: "team", label: "Équipe d'agents" },
  { key: "pools", label: "Lots de ressources" },
  { key: "machine", label: "Machine" },
  { key: "kickoff", label: "Première mission" },
];
const IDLE: Record<StepKey, StepStatus> = Object.fromEntries(STEPS.map((s) => [s.key, { state: "pending" }])) as Record<StepKey, StepStatus>;

export function ProjectGenesisPage() {
  const { workspaceSlug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: ws } = useQuery({
    queryKey: ["workspace-by-slug", workspaceSlug],
    enabled: !!workspaceSlug,
    queryFn: async () => {
      const { data } = await supabase.from("workspaces").select("id, name, slug").eq("slug", workspaceSlug!).maybeSingle();
      return data as { id: string; name: string; slug: string } | null;
    },
  });

  const [phase, setPhase] = useState<Phase>("brief");
  const [brief, setBrief] = useState("");
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [plan, setPlan] = useState<GenesisPlan | null>(null);
  const [names, setNames] = useState({ project: "", service: "" });
  const [kickoff, setKickoff] = useState(true);
  const [steps, setSteps] = useState(IDLE);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const seq = useRef(0);
  const say = (role: Message["role"], body: ReactNode) => setMessages((m) => [...m, { id: ++seq.current, role, body }]);

  async function plan_(text: string, next: Answer[]) {
    if (!ws) return;
    setPhase("planning");
    try {
      const p = await planGenesis(ws.id, text, next);
      setPlan(p);
      setNames({ project: p.project.name, service: p.service.name });
      setPhase("review");
      say("assistant", <PlanMessage plan={p} first={next.length === 0} onAnswer={(q, a) => answer(text, next, q, a)} />);
    } catch (e) {
      setPhase(plan ? "review" : "brief");
      say("assistant", <span className="text-red-600">Je n'ai pas pu composer le projet : {e instanceof Error ? e.message : "erreur inconnue"}. Reformulez, ou réessayez dans un instant.</span>);
    }
  }

  function start(text: string) {
    const t = text.trim();
    if (t.length < 8) return;
    setBrief(t);
    setAnswers([]);
    say("user", t);
    void plan_(t, []);
  }

  function answer(text: string, prev: Answer[], question: string, value: string) {
    const next = [...prev.filter((a) => a.question !== question), { question, answer: value }];
    setAnswers(next);
    say("user", value);
    void plan_(text, next);
  }

  function correct(value: string) {
    const v = value.trim();
    if (!v || !brief) return;
    const next = [...answers, { question: "", answer: v }];
    setAnswers(next);
    say("user", v);
    void plan_(brief, next);
  }

  async function create() {
    if (!ws || !plan) return;
    setPhase("building");
    setSteps(IDLE);
    say("assistant", "Je construis le projet. Chaque élément se coche quand il existe vraiment.");
    try {
      const r = await buildGenesis({
        workspace: ws, userId: user?.id ?? null, plan, names, kickoff,
        onStep: (key, status) => setSteps((s) => ({ ...s, [key]: status })),
      });
      setResult(r);
      setPhase("done");
      void queryClient.invalidateQueries({ queryKey: ["projects", ws.id] });
      say("assistant", <DoneMessage result={r} base={`/app/${ws.slug}/${r.project.slug}/service/${r.service.id}`} onOpen={(to) => navigate(to)} />);
    } catch (e) {
      setSteps((s) => {
        const running = (Object.keys(s) as StepKey[]).find((k) => s[k].state === "running");
        return running ? { ...s, [running]: { state: "error", detail: e instanceof Error ? e.message : "échec" } } : s;
      });
      setPhase("review");
      say("assistant", <span className="text-red-600">La construction s'est arrêtée : {e instanceof Error ? e.message : "erreur inconnue"}.</span>);
    }
  }

  const crumbs = (
    <>
      <button onClick={() => navigate(ORGS_ALL)} className="text-muted-foreground transition-colors hover:text-foreground">Organisations</button>
      <span className="text-muted-foreground/60">/</span>
      <button onClick={() => navigate(projectsAll(workspaceSlug ?? ""))} className="truncate text-muted-foreground transition-colors hover:text-foreground">{ws?.name ?? workspaceSlug}</button>
      <span className="text-muted-foreground/60">/</span>
      <span className="font-medium">Nouveau projet</span>
    </>
  );

  if (phase === "brief" && !plan) {
    return (
      <div className="relative flex min-h-screen flex-col bg-background text-foreground [&>:not(canvas)]:relative">
        <SwarmBackdrop density={0.0022} from={50} className="fixed" />
        <SelectionTopBar crumbs={crumbs} />
        <main className="mx-auto flex w-full max-w-[760px] flex-1 flex-col justify-center px-6 pb-24">
          <h1 className="text-[32px] font-medium leading-tight tracking-tight">Que doit accomplir votre projet ?</h1>
          <p className="mt-2 text-[15px] text-muted-foreground">
            Une phrase suffit. Je compose l'équipe d'agents, ses outils, sa machine et sa première mission, et je vous montre tout avant de créer.
          </p>
          <Composer
            className="mt-8" autoFocus large disabled={!ws}
            placeholder="Ex. une équipe qui répond aux tickets du support en moins d'une heure"
            onSubmit={start}
          />
          <div className="mt-5 flex flex-wrap gap-2">
            {EXAMPLES.map((e) => (
              <button
                key={e} type="button" onClick={() => start(e)} disabled={!ws}
                className="rounded-full border border-border/80 px-3 py-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
              >
                {e}
              </button>
            ))}
          </div>
          <button
            type="button" onClick={() => navigate(`/orgs/${workspaceSlug}/projects?empty=1`)}
            className="mt-10 self-start text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Créer plutôt un projet vide
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <SelectionTopBar crumbs={crumbs} />
      <div className="flex min-h-0 flex-1">
        {/* La conversation : ce que l'assistant a décidé, ce qu'il demande. */}
        <aside className="flex w-[400px] shrink-0 flex-col border-r border-border/60">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-6">
            <AnimatePresence initial={false}>
              {messages.map((m) => (
                <motion.div
                  key={m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
                  className={cn("text-[13.5px] leading-relaxed", m.role === "user" ? "ml-10 rounded-2xl bg-muted px-3.5 py-2.5" : "")}
                >
                  {m.role === "assistant" && (
                    <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground"><SparkleIcon className="h-3.5 w-3.5" weight="fill" /> Assistant</div>
                  )}
                  {m.body}
                </motion.div>
              ))}
            </AnimatePresence>
            {phase === "planning" && <PlanningNarration />}
          </div>
          <div className="border-t border-border/60 p-4">
            {phase === "review" && (
              <div className="mb-3 space-y-2.5">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={kickoff} onChange={(e) => setKickoff(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                  Lancer la première mission tout de suite
                </label>
                <button
                  type="button" onClick={() => void create()}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  Créer le projet <ArrowRightIcon className="h-4 w-4" />
                </button>
              </div>
            )}
            <Composer
              disabled={phase !== "review"}
              placeholder={phase === "review" ? "Une précision ? Ex. plutôt Slack que Teams" : "…"}
              onSubmit={correct}
            />
          </div>
        </aside>

        {/* La maquette : le projet qui se compose, puis qui se construit. */}
        <main className="min-h-0 flex-1 overflow-y-auto bg-muted/20 px-8 py-8">
          {plan ? (
            <GenesisCanvas
              plan={plan} names={names} onNames={setNames}
              editable={phase === "review"} dimmed={phase === "planning"}
              steps={phase === "building" || phase === "done" ? steps : null}
              result={result}
            />
          ) : (
            <CanvasSkeleton />
          )}
        </main>
      </div>
    </div>
  );
}

// ── La conversation ──────────────────────────────────────────────────────────

/** Ce que l'assistant fait pendant qu'il conçoit (une minute environ) : dit, pas seulement attendu. */
const NARRATION = [
  "Je lis votre demande et je choisis les rôles dont elle a besoin…",
  "J'écris la fiche de poste de chaque agent : mission, méthode, limites…",
  "Je décide qui passe la main à qui, et qui relit qui…",
  "Je choisis les outils et les apps de chacun…",
  "Je relis la qualité de chaque rôle, et je réécris les plus faibles…",
  "Je prépare l'espace, la machine s'il en faut une, et le rythme de l'équipe…",
];

function PlanningNarration() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, NARRATION.length - 1)), 9000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="space-y-1.5 text-[13px]">
      {NARRATION.slice(0, i + 1).map((line, k) => (
        <motion.div key={line} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={cn("flex items-start gap-2", k < i && "text-muted-foreground")}>
          {k < i ? <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleNotchIcon className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary" />}
          {line}
        </motion.div>
      ))}
    </div>
  );
}

function PlanMessage({ plan, first, onAnswer }: { plan: GenesisPlan; first: boolean; onAnswer: (question: string, value: string) => void }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const lead = plan.blueprint.members.find((m) => m.lead) ?? plan.blueprint.members[0];
  return (
    <div className="space-y-3">
      <p>
        {first ? "Voici ce que je propose" : "J'ai ajusté le projet"} : <strong>{plan.project.name}</strong>, avec une équipe de {plan.blueprint.members.length} agents
        {lead ? <> animée par <strong>{lead.name}</strong></> : null}
        {plan.machine.needed ? <>, et une machine pour {plan.machine.why.replace(/^Les agents en ont besoin pour /, "").replace(/\.$/, "")}</> : null}.
      </p>
      {plan.assumptions.length > 0 && (
        <div>
          <div className="mb-1 text-[12px] font-medium text-muted-foreground">J'ai décidé pour vous</div>
          <ul className="space-y-1">
            {plan.assumptions.map((a) => <li key={a} className="flex gap-2"><CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{a}</li>)}
          </ul>
        </div>
      )}
      {plan.questions.map((q) => {
        const current = picked[q.id] ?? q.default;
        return (
          <div key={q.id} className="rounded-xl border border-border/70 p-3">
            <div className="font-medium">{q.question}</div>
            {q.why && <div className="mt-0.5 text-[12px] text-muted-foreground">{q.why}</div>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {q.options.map((o) => (
                <button
                  key={o} type="button"
                  onClick={() => { if (o === current) return; setPicked((p) => ({ ...p, [q.id]: o })); onAnswer(q.question, o); }}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[12.5px] transition-colors",
                    o === current ? "border-primary/50 bg-primary/10 text-foreground" : "border-border/80 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {o}{o === q.default && o === current ? " · retenu" : ""}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <p className="text-muted-foreground">
        {plan.questions.length ? "Rien n'est obligatoire : sans réponse, je garde ce qui est retenu." : "Je n'ai pas de question."} Vérifiez à droite, puis créez.
      </p>
      {plan.origin === "fallback" && (
        <p className="text-[12px] text-amber-700 dark:text-amber-400">Le modèle n'a pas répondu : je suis parti d'une équipe type du catalogue, adaptée à votre demande.</p>
      )}
    </div>
  );
}

function DoneMessage({ result, base, onOpen }: { result: BuildResult; base: string; onOpen: (to: string) => void }) {
  const missing = result.deploy?.missingPlugs ?? [];
  return (
    <div className="space-y-3">
      <p><strong>{result.project.name}</strong> est prêt : {result.deploy?.agents.length ?? 0} agents au travail dans l'espace « {result.service.name} ».</p>
      {missing.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="font-medium">Il reste à brancher {missing.length > 1 ? "ces apps" : "cette app"}</div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">Une connexion demande votre compte : je ne peux pas le faire à votre place.</div>
          <div className="mt-2 flex flex-wrap gap-1.5">{missing.map((m) => <span key={m} className="rounded-full bg-muted px-2 py-0.5 text-[12px]">{m}</span>)}</div>
          <button type="button" onClick={() => onOpen(`${base}/connectors`)} className="mt-2 text-[12.5px] font-medium text-primary hover:underline">Connecter maintenant</button>
        </div>
      )}
      <button
        type="button" onClick={() => onOpen(`${base}/projects`)}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
      >
        Ouvrir l'espace <ArrowRightIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

function Composer({ onSubmit, placeholder, disabled, autoFocus, large, className }: {
  onSubmit: (text: string) => void; placeholder: string; disabled?: boolean; autoFocus?: boolean; large?: boolean; className?: string;
}) {
  const [text, setText] = useState("");
  const send = () => {
    if (!text.trim() || disabled) return;
    onSubmit(text);
    setText("");
  };
  return (
    <div className={cn("flex items-end gap-2 rounded-2xl border border-border bg-card px-3 py-2.5 focus-within:border-foreground/30", disabled && "opacity-60", className)}>
      <textarea
        value={text} onChange={(e) => setText(e.target.value)} autoFocus={autoFocus} disabled={disabled}
        rows={large ? 3 : 1} placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        className={cn("min-w-0 flex-1 resize-none bg-transparent outline-none placeholder:text-muted-foreground", large ? "text-[16px] leading-relaxed" : "text-[13.5px]")}
      />
      <button
        type="button" onClick={send} disabled={disabled || !text.trim()} aria-label="Envoyer"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
      >
        <ArrowUpIcon className="h-4 w-4" weight="bold" />
      </button>
    </div>
  );
}

// ── La maquette ──────────────────────────────────────────────────────────────

const appear = (i: number) => ({ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.28, delay: i * 0.07 } });

function StepMark({ status }: { status?: StepStatus | null }) {
  if (!status || status.state === "pending") return null;
  const map = {
    running: <CircleNotchIcon className="h-4 w-4 animate-spin text-primary" />,
    done: <CheckCircleIcon className="h-4 w-4 text-emerald-600" weight="fill" />,
    warn: <WarningCircleIcon className="h-4 w-4 text-amber-500" weight="fill" />,
    error: <WarningCircleIcon className="h-4 w-4 text-red-600" weight="fill" />,
    skipped: <MinusCircleIcon className="h-4 w-4 text-muted-foreground" />,
  } as const;
  return <span title={status.detail} className="shrink-0">{map[status.state]}</span>;
}

function Node({ title, icon, status, children, className, i = 0 }: {
  title: string; icon: ReactNode; status?: StepStatus | null; children: ReactNode; className?: string; i?: number;
}) {
  return (
    <motion.section
      {...appear(i)}
      className={cn(
        "rounded-2xl border bg-card p-4 transition-colors",
        status?.state === "done" ? "border-emerald-500/40" : status?.state === "running" ? "border-primary/50" : "border-border/70",
        className,
      )}
    >
      <div className="mb-2 flex items-center gap-2 text-[12px] font-medium uppercase tracking-wide text-muted-foreground">
        {icon}<span className="flex-1">{title}</span><StepMark status={status} />
      </div>
      {children}
      {status?.detail && status.state !== "done" && <div className="mt-2 text-[12px] text-muted-foreground">{status.detail}</div>}
    </motion.section>
  );
}

function GenesisCanvas({ plan, names, onNames, editable, dimmed, steps, result }: {
  plan: GenesisPlan; names: { project: string; service: string }; onNames: (n: { project: string; service: string }) => void;
  editable: boolean; dimmed: boolean; steps: Record<StepKey, StepStatus> | null; result: BuildResult | null;
}) {
  const bp = plan.blueprint;
  const createdByKey = new Map((result?.deploy?.agents ?? []).map((a) => [a.key, a]));
  const poolOf = new Map((result?.deploy?.pools ?? []).map((p) => [p.agent_id, p]));
  const plugs = bp.plugs ?? [];
  return (
    <div className={cn("mx-auto grid max-w-[1100px] gap-4 transition-opacity lg:grid-cols-[1fr_300px]", dimmed && "opacity-50")}>
      <div className="space-y-4">
        <Node title="Projet" icon={<CubeIcon className="h-4 w-4" />} status={steps?.project} i={0}>
          <div className="flex items-start gap-3">
            <Monogram name={names.project || plan.project.name} size={44} className="rounded-xl" />
            <div className="min-w-0 flex-1">
              <input
                value={names.project} disabled={!editable} onChange={(e) => onNames({ ...names, project: e.target.value })}
                className="w-full bg-transparent text-[20px] font-medium tracking-tight outline-none disabled:cursor-default"
              />
              <p className="text-[13px] text-muted-foreground">{plan.project.description}</p>
            </div>
          </div>
        </Node>

        <Node title="Espace de travail" icon={<StackIcon className="h-4 w-4" />} status={steps?.service} i={1}>
          <input
            value={names.service} disabled={!editable} onChange={(e) => onNames({ ...names, service: e.target.value })}
            className="w-full bg-transparent text-[16px] font-medium outline-none disabled:cursor-default"
          />
          <p className="text-[12.5px] text-muted-foreground">Là où l'équipe travaille : ses missions, ses connexions, ses connaissances.</p>
        </Node>

        <Node title={`Équipe · ${bp.members.length} agents`} icon={<span className="text-[14px] leading-none">{bp.emoji}</span>} status={steps?.team} i={2}>
          <div className="text-[16px] font-medium">{bp.name}</div>
          <p className="text-[13px] text-muted-foreground">{bp.mission}</p>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {bp.members.map((m, idx) => {
              const made = createdByKey.get(m.key);
              const pool = made ? poolOf.get(made.id) : undefined;
              return (
                <motion.div key={m.key} {...appear(idx + 3)} className={cn("flex gap-3 rounded-xl border p-3", made ? "border-emerald-500/30" : "border-border/60")}>
                  <AgentIdentity seed={m.name} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[14px] font-medium">{m.name}</span>
                      {m.lead && <span className="rounded-full bg-primary/10 px-1.5 text-[11px] text-primary">anime</span>}
                      {made && <CheckCircleIcon className="ml-auto h-4 w-4 shrink-0 text-emerald-600" weight="fill" />}
                    </div>
                    <div className="truncate text-[12.5px] text-muted-foreground">{m.role}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1 text-[11.5px]">
                      {m.tools.slice(0, 3).map((t) => <span key={t.kind} className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{t.kind.replace(/_/g, " ")}</span>)}
                      {(m.connectors ?? []).slice(0, 3).map((c) => <span key={c} className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{c}</span>)}
                      <span className={cn("rounded px-1.5 py-0.5", pool?.assigned ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                        {pool?.assigned ? "lot donné" : "son lot"}
                      </span>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </Node>
      </div>

      <div className="space-y-4">
        <Node title="Lots de ressources" icon={<StackIcon className="h-4 w-4" />} status={steps?.pools} i={3}>
          <p className="text-[13px]">Chaque agent reçoit un lot : ses outils, ses apps et ses coéquipiers. Rien d'autre ne lui est ouvert.</p>
        </Node>
        <Node title="Apps" icon={<PlugsConnectedIcon className="h-4 w-4" />} i={4}>
          {plugs.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">Aucune app à brancher : le web et la base de connaissances suffisent.</p>
          ) : (
            <ul className="space-y-1.5 text-[13px]">
              {plugs.map((p) => (
                <li key={p.slug} className="flex items-start gap-2">
                  <span className="font-medium">{p.name}</span>
                  <span className="text-[12px] text-muted-foreground">{p.why}</span>
                </li>
              ))}
            </ul>
          )}
        </Node>
        <Node title="Machine" icon={<DesktopTowerIcon className="h-4 w-4" />} status={steps?.machine} i={5}>
          {plan.machine.needed ? (
            <>
              <div className="text-[14px] font-medium">{plan.machine.name}</div>
              <p className="text-[12.5px] text-muted-foreground">{plan.machine.why}</p>
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">{plan.machine.why}</p>
          )}
        </Node>
        {(bp.routines.length > 0 || bp.kickoff) && (
          <Node title="Rythme" icon={<ClockIcon className="h-4 w-4" />} status={steps?.kickoff} i={6}>
            <ul className="space-y-1.5 text-[13px]">
              {bp.kickoff && <li><span className="font-medium">Première mission</span> · {bp.kickoff.title}</li>}
              {bp.routines.map((r) => <li key={r.label}><span className="font-medium">{r.label}</span> · {describeCron(r.cron)}</li>)}
            </ul>
          </Node>
        )}
      </div>
    </div>
  );
}

function CanvasSkeleton() {
  return (
    <div className="mx-auto grid max-w-[1100px] gap-4 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        {[88, 64, 260].map((h, i) => (
          <motion.div key={i} {...appear(i)} className="animate-pulse rounded-2xl border border-dashed border-border/70 bg-card/50" style={{ height: h }} />
        ))}
      </div>
      <div className="space-y-4">
        {[90, 90, 90].map((h, i) => (
          <motion.div key={i} {...appear(i + 3)} className="animate-pulse rounded-2xl border border-dashed border-border/70 bg-card/50" style={{ height: h }} />
        ))}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RobotIcon,
  FlowArrowIcon,
  PlugsConnectedIcon,
  StackIcon,
  DatabaseIcon,
  ChartBarIcon,
  UsersThreeIcon,
  KanbanIcon,
  ArrowRightIcon,
} from "@phosphor-icons/react";
import { AgentMarkdown } from "@/components/AgentMarkdown";
import { InlineUiProvider } from "@/features/internal-agents/UiBlocks";
import { ChatComposer } from "@/components/ui/chat-composer";
import { supabase } from "@/lib/supabase";
import { callEdge } from "@/lib/edge";
import { cn } from "@/lib/utils";
import { SwarmField, useDocumentTone, type SwarmShape } from "@/components/swarm/SwarmField";
import { useIconShape } from "@/components/swarm/iconShape";
import { MessageArtifacts, type AiArtifact } from "@/features/ai-agent/Artifacts";
import { DocumentCanvas } from "@/features/ai-agent/DocumentCanvas";

/**
 * LA CONSOLE.
 *
 * L'assistant existait déjà, mais en PANNEAU : une colonne à côté d'une page,
 * qui commentait ce qu'on avait sous les yeux. La console est l'inverse. Elle
 * occupe l'écran entier et ne commente rien : on lui demande, elle fait, et
 * elle rend le résultat en composants (indicateurs, graphiques, cartes d'objets,
 * renvois vers la page concernée) plutôt qu'en marche à suivre.
 *
 * Le moteur est le même (ai-agent-chat, et sa quarantaine d'outils). Ce qui
 * change tient en un drapeau : `surface: "console"`, qui ajoute au prompt la
 * doctrine de console — tu fais, tu montres, et tu ne renvoies jamais quelqu'un
 * vers un onglet pour une chose que tes outils savent faire.
 *
 * La conversation ouverte vit dans l'adresse (`/assistant/<id>`), donc un lien
 * se partage et un rechargement retombe sur le même fil.
 */

interface AiMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata: { provider?: string; model?: string } | null;
  created_at: string;
}

/** Ce que la console sait faire, dit par l'exemple. Un verbe, une phrase, et la
 *  demande réelle qu'on enverrait : une capacité abstraite ne se clique pas. */
const CAPABILITIES = [
  {
    icon: RobotIcon,
    title: "Construire un agent",
    hint: "Son rôle, ses outils, ses connaissances",
    prompt: "Crée un agent qui trie les tickets de support entrants, répond aux questions courantes en citant notre documentation, et escalade le reste. Donne-lui ce dont il a besoin.",
  },
  {
    icon: FlowArrowIcon,
    title: "Automatiser un travail",
    hint: "Une routine qui tourne toute seule",
    prompt: "Automatise ceci : chaque lundi matin, relever les missions en retard, en faire un résumé, et le poster là où l'équipe le lira.",
  },
  {
    icon: PlugsConnectedIcon,
    title: "Connecter un outil",
    hint: "Une application, et qui peut s'en servir",
    prompt: "Quelles applications sont connectées sur ce projet, et lesquelles me manquent pour que mes agents travaillent vraiment ?",
  },
  {
    icon: StackIcon,
    title: "Régler les accès",
    hint: "Ce qu'un agent a le droit d'atteindre",
    prompt: "Montre-moi les profils d'accès du projet, qui les porte, et dis-moi si un agent a plus d'accès qu'il ne lui en faut.",
  },
  {
    icon: DatabaseIcon,
    title: "Nourrir la connaissance",
    hint: "Les sources que les agents consultent",
    prompt: "Crée une collection de connaissance pour notre documentation produit et indexe-y les pages que je vais te donner.",
  },
  {
    icon: ChartBarIcon,
    title: "Voir les chiffres",
    hint: "Activité, coûts, échecs",
    prompt: "Fais-moi le point sur ce service : activité des agents, coûts des modèles, ce qui a échoué cette semaine. En indicateurs et en graphiques.",
  },
  {
    icon: UsersThreeIcon,
    title: "Monter une équipe",
    hint: "Plusieurs agents qui se répartissent le travail",
    prompt: "Monte une équipe d'agents qui gère notre support client de bout en bout : tri, réponses sourcées, escalade technique, documentation.",
  },
  {
    icon: KanbanIcon,
    title: "Lancer une mission",
    hint: "Un objectif confié aux agents",
    prompt: "Ouvre une mission pour préparer le lancement de notre prochaine version, découpe-la en tâches et confie-les aux bons agents.",
  },
] as const;

export function AssistantConsole({
  workspaceId, projectId, conversationId, onConversation,
}: {
  workspaceId: string;
  projectId: string;
  /** La conversation ouverte, portée par l'adresse. `null` : un fil neuf. */
  conversationId: string | null;
  onConversation: (id: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [docMarkdown, setDocMarkdown] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState<string | undefined>(undefined);

  const { data: messages } = useQuery({
    queryKey: ["ai_messages", conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      const { data } = await supabase
        .from("ai_messages").select("*")
        .eq("conversation_id", conversationId!)
        .order("created_at", { ascending: true });
      return (data ?? []) as AiMessage[];
    },
  });

  const { data: artifacts } = useQuery({
    queryKey: ["ai_artifacts", conversationId],
    enabled: !!conversationId,
    queryFn: async () => {
      const { data } = await supabase
        .from("ai_artifacts")
        .select("id, message_id, kind, title, content, data, language, created_at")
        .eq("conversation_id", conversationId!)
        .order("created_at", { ascending: true });
      return (data ?? []) as AiArtifact[];
    },
  });

  const artifactsByMessage = useMemo(() => {
    const map: Record<string, AiArtifact[]> = {};
    for (const a of artifacts ?? []) (map[a.message_id] ??= []).push(a);
    return map;
  }, [artifacts]);

  // Le fil suit la dernière ligne écrite, y compris pendant que ça réfléchit.
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages?.length, sending]);

  // Changer de conversation vide le brouillon : il appartenait à l'autre fil.
  useEffect(() => { setError(null); }, [conversationId]);

  async function send(text?: string, model?: string) {
    const content = (text ?? input).trim();
    if (!content || sending) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setSending(true);
    setError(null);
    setInput("");
    try {
      const res = await callEdge<{ conversation_id: string }>("ai-agent-chat", {
        workspace_id: workspaceId,
        project_id: projectId,
        conversation_id: conversationId,
        message: content,
        // Le drapeau qui change la doctrine côté serveur : ici, la réponse EST
        // l'écran. Pas de snapshot de page : il n'y a pas de page derrière.
        surface: "console",
        ...(model && model !== "auto" ? { model } : {}),
      }, controller.signal);
      if (res.conversation_id !== conversationId) onConversation(res.conversation_id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["assistant_convos", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["ai_messages", res.conversation_id] }),
        queryClient.invalidateQueries({ queryKey: ["ai_artifacts", res.conversation_id] }),
      ]);
      // La console écrit dans tout le produit : ce qu'elle vient de créer doit
      // apparaître dans les listes derrière elle, sans rechargement.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["internal_agents"] }),
        queryClient.invalidateQueries({ queryKey: ["workflows"] }),
        queryClient.invalidateQueries({ queryKey: ["resource_pools"] }),
        queryClient.invalidateQueries({ queryKey: ["rag_collections"] }),
        queryClient.invalidateQueries({ queryKey: ["pj_projects"] }),
      ]);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  }

  /** Arrêter le tour en cours. L'appel serveur peut encore aboutir : on cesse
   *  de l'attendre et on recharge le fil, pour voir ce qu'il a tout de même
   *  écrit. */
  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    if (conversationId) {
      queryClient.invalidateQueries({ queryKey: ["ai_messages", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["ai_artifacts", conversationId] });
    }
  }

  const empty = !conversationId || (messages?.length ?? 0) === 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div ref={scrollerRef} className={cn("min-h-0 flex-1", empty ? "overflow-hidden" : "overflow-y-auto")}>
        {empty ? (
          <Welcome busy={sending} onPick={(p) => void send(p)} />
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-5 py-8">
            {messages!.map((m, i) => (
              <Turn
                key={m.id}
                message={m}
                artifacts={artifactsByMessage[m.id] ?? []}
                onOpenDoc={(md, title) => { setDocTitle(title); setDocMarkdown(md); }}
                onPick={(t) => void send(t)}
                optionsDisabled={sending || i !== messages!.length - 1}
              />
            ))}
            {sending && <Thinking />}
          </div>
        )}
      </div>

      <div className="shrink-0 px-5 pb-5 pt-2">
        <ChatComposer
          value={input}
          onValueChange={setInput}
          onSubmit={({ message, model }) => void send(message, model)}
          loading={sending}
          running={sending}
          onStop={sending ? stop : undefined}
          placeholder="Demandez une action, un chiffre, un agent…"
        />
        {error && <p className="mt-2 text-center text-11 text-destructive">{error}</p>}
      </div>

      <DocumentCanvas
        open={docMarkdown !== null}
        onOpenChange={(o) => { if (!o) { setDocMarkdown(null); setDocTitle(undefined); } }}
        initialMarkdown={docMarkdown ?? ""}
        title={docTitle}
      />
    </div>
  );
}

/* ── L'accueil ───────────────────────────────────────────────────────────────
   (11/12/2026) La console comme une présence, dans le registre Swarm du site :
   une tête faite de traits qui tourne doucement à droite et écoute. Survoler
   une capacité redessine les traits en son icône, cliquer les disperse et la
   demande part ; pendant le travail, ils filent en flux. Au-dessus, une ligne
   d'état qui vit (l'heure, ce qui est survolé) et une demande d'exemple qui
   s'écrit d'elle-même. */

const HEAD: SwarmShape = { kind: "head" };
const FLOW: SwarmShape = { kind: "flow" };

/** L'heure qui passe, à la seconde : la console est en ligne, ça se voit. */
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Les demandes d'exemple, tapées puis effacées l'une après l'autre. */
function useTypedPrompt(paused: boolean) {
  const [i, setI] = useState(0);
  const [n, setN] = useState(0);
  const [erasing, setErasing] = useState(false);
  const full: string = CAPABILITIES[i].prompt;
  useEffect(() => {
    if (paused) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setN(full.length); return; }
    let delay = erasing ? 9 : 26;
    if (!erasing && n === full.length) delay = 2600;
    const t = window.setTimeout(() => {
      if (!erasing && n < full.length) setN(n + 1);
      else if (!erasing) setErasing(true);
      else if (n > 0) setN(Math.max(0, n - 4));
      else { setErasing(false); setI((i + 1) % CAPABILITIES.length); }
    }, delay);
    return () => window.clearTimeout(t);
  }, [n, erasing, full, i, paused]);
  return { index: i, text: full.slice(0, n), done: n === full.length };
}

/** L'écran d'accueil : ce que la console sait faire, dit par huit demandes
 *  réelles. Les cartes ENVOIENT la demande, elles ne la recopient pas dans le
 *  champ : la première fois, on ne sait pas encore quoi écrire. */
function Welcome({ busy, onPick }: { busy: boolean; onPick: (prompt: string) => void }) {
  const tone = useDocumentTone();
  const clock = useClock();
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [burst, setBurst] = useState(0);
  const typed = useTypedPrompt(busy || hover !== null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 900));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cap = hover !== null ? CAPABILITIES[hover] : null;
  const iconShape = useIconShape(cap ? `console:${cap.title}` : "console:none", cap?.icon, HEAD);
  const shape = busy ? FLOW : cap ? iconShape : HEAD;
  const status = busy ? "je m'en occupe" : cap ? cap.title.toLowerCase() : "à l'écoute";

  const pick = (prompt: string) => {
    if (busy) return;
    setBurst((b) => b + 1);
    onPick(prompt);
  };

  return (
    <div ref={rootRef} className="relative h-full overflow-y-auto">
      <SwarmField
        shape={shape}
        tone={tone}
        density={wide ? 0.011 : 0.006}
        maxCount={14000}
        free={busy ? 0.6 : 0.04}
        scatter={burst}
        fit={wide ? { x: 0.77, y: 0.5, w: 0.38, h: 0.8 } : { x: 0.5, y: 0.5, w: 0.9, h: 0.9 }}
        style={wide ? undefined : { opacity: 0.3 }}
      />

      <div className="relative flex min-h-full items-center px-6 py-10 lg:px-[6%]">
        <div className="w-full max-w-[560px]">
          <div className="sd-rise flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ff2e63] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#ff2e63]" />
            </span>
            <span>Console</span>
            <span className="text-muted-foreground/50">·</span>
            <span className="text-foreground">{status}</span>
            <span className="ml-auto tabular-nums text-muted-foreground/70">{clock}</span>
          </div>

          <h1 className="sd-rise mt-6 text-[clamp(36px,3.6vw,52px)] font-medium leading-[1.02] tracking-[-0.035em] text-foreground" style={{ animationDelay: "80ms" }}>
            Que faisons-<span className="sd-swarm-text">nous ?</span>
          </h1>
          <p className="sd-rise mt-3 max-w-[46ch] text-[15px] leading-relaxed text-muted-foreground" style={{ animationDelay: "140ms" }}>
            Décrivez ce que vous voulez obtenir. Je le construis ici, et je vous montre le résultat.
          </p>

          {/* La demande d'exemple qui s'écrit : un clic l'envoie telle quelle. */}
          <button
            type="button"
            disabled={busy}
            onClick={() => pick(CAPABILITIES[typed.index].prompt)}
            className="sd-rise group mt-6 flex min-h-[64px] w-full items-start gap-2.5 rounded-2xl border border-border/60 bg-card/60 px-4 py-3 text-left font-mono text-[12.5px] leading-relaxed text-foreground/85 transition-colors hover:border-foreground/25 disabled:opacity-50"
            style={{ animationDelay: "200ms" }}
          >
            <span className="select-none text-[#ff2e63]">›</span>
            <span className="min-w-0 flex-1">
              {typed.text}
              <span className="sd-caret ml-px inline-block h-[1.05em] w-[7px] translate-y-[2px] bg-foreground/70" aria-hidden />
            </span>
            <span className="shrink-0 self-center rounded-full border border-border/70 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground transition-colors group-hover:border-foreground/30 group-hover:text-foreground">
              Envoyer
            </span>
          </button>

          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            {CAPABILITIES.map((c, i) => (
              <button
                key={c.title}
                type="button"
                disabled={busy}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover((h) => (h === i ? null : h))}
                onFocus={() => setHover(i)}
                onBlur={() => setHover((h) => (h === i ? null : h))}
                onClick={() => pick(c.prompt)}
                className="sd-rise group flex items-center gap-3 rounded-2xl border border-border/60 bg-card/70 px-3 py-2.5 text-left transition-[border-color,transform,background-color] duration-200 hover:-translate-y-0.5 hover:border-foreground/25 hover:bg-card disabled:opacity-50"
                style={{ animationDelay: `${260 + i * 45}ms` }}
              >
                <span className="w-4 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/70">{String(i + 1).padStart(2, "0")}</span>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-foreground/[0.06] text-foreground transition-colors duration-200 group-hover:bg-[#3a2bff] group-hover:text-white">
                  <c.icon className="h-4 w-4" weight="bold" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-13 font-medium text-foreground">{c.title}</span>
                  <span className="mt-0.5 block truncate text-11 text-muted-foreground">{c.hint}</span>
                </span>
                <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 -translate-x-1 text-muted-foreground opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Pendant un tour : une pastille de traits qui filent, plutôt qu'une roue. */
function Thinking() {
  const tone = useDocumentTone();
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-8 w-[120px] overflow-hidden rounded-full border border-border/60">
        <SwarmField tone={tone} density={0.03} maxCount={500} free={0.5} interactive={false} />
      </div>
      <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Je m'en occupe</span>
    </div>
  );
}

function Turn({
  message, artifacts, onOpenDoc, onPick, optionsDisabled,
}: {
  message: AiMessage;
  artifacts: AiArtifact[];
  onOpenDoc: (md: string, title?: string) => void;
  onPick: (text: string) => void;
  optionsDisabled: boolean;
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-muted px-4 py-2.5 text-14 leading-relaxed text-foreground">
          {message.content}
        </div>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      {/* Le rendu partagé des agents : tableaux triables, code, et les blocs
          ```ui (indicateurs, graphiques, cartes d'objets, renvois). */}
      <InlineUiProvider onPick={onPick} optionsDisabled={optionsDisabled}>
        <div className="chat-prose break-words text-14">
          <AgentMarkdown content={message.content ?? ""} />
        </div>
      </InlineUiProvider>
      {artifacts.length > 0 && <MessageArtifacts artifacts={artifacts} onOpenDocument={onOpenDoc} />}
    </div>
  );
}

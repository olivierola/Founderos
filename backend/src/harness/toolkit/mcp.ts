// L'outillage d'un agent FounderOS sur le Claude Agent SDK (docs/harness-opencode/03,
// repris) : un serveur MCP en processus PAR SESSION, dont les outils exécutent
// dans le processus du backend.
//
//   - le noyau (grep, open_lot, build_context, context_page, remember,
//     read_tool_output, todowrite, question, skill) et les outils regroupés du
//     catalogue, servis par l'ancien jeu d'outils (runtime.ts, loadKit) ;
//   - les lots : l'agent principal ne voit que le noyau et les lots ouverts. Le
//     SDK déclare tous les outils au sous-processus ; la passerelle
//     (llm-gateway.ts) n'en montre que ceux-là au modèle, avec leurs vrais
//     schémas, et l'exécution d'un outil hors de la vue est refusée ici ;
//   - les spécialistes : des sous-agents du SDK (AgentDefinition), chacun avec
//     ses seuls outils et ses skills ;
//   - le hook PreToolUse (engine.ts) donne à chaque appel son identifiant, ses
//     arguments complets et l'agent qui l'a lancé (principal ou spécialiste).

import { AsyncLocalStorage } from "node:async_hooks";
import { createSdkMcpServer, tool, type AgentDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import {
  LOTS, MEMORY_KINDS, buildKitTools, legacyAliases, uncovered,
  type KitTool, type LegacyToolset, type LotId,
} from "./catalogue.ts";
import {
  availableContextTypes, buildContext, contextPage, newContextState, pinnedBlock,
  type SessionContextState,
} from "./context.ts";
import { GREP_TYPE_DOC, grep, grepTypesFor, type GrepType, type SearchIndex } from "./grep.ts";
import { activeSpecialists, specialistSystem, type ActiveSpecialist, type KitSkill } from "./specialists.ts";
import { READ_OUTPUT_TOOL, type OutputStore } from "../outputs.ts";

/** Le nom du serveur MCP des outils FounderOS : leurs noms complets sont mcp__founderos__<outil>. */
export const KIT_SERVER = "founderos";
export const mcpName = (name: string) => `mcp__${KIT_SERVER}__${name}`;

/** Ce que l'outillage reçoit de l'ancien moteur pour un agent. */
export interface Kit {
  agentName: string;
  isOrchestrator: boolean;
  legacy: LegacyToolset;
  skills: KitSkill[];
  /** L'index de recherche de l'agent (0308) : absent, pas de grep. */
  search?: SearchIndex;
}

/** L'état d'une session : ses lots ouverts et son contexte. */
export interface KitSession {
  /** Le dernier lot ouvert. */
  lot: LotId | null;
  /** Les lots ouverts dans cette session : ils le restent (la liste d'outils ne fait que grandir). */
  opened: LotId[];
  context: SessionContextState;
}

/**
 * Un lot ouvert reste ouvert pour toute la session (HARNESS_STICKY_LOTS=0 :
 * un seul lot à la fois, comme avant). Retirer des outils en cours de run
 * change la liste d'outils, qui ouvre la requête : tout le cache de
 * l'historique était perdu à chaque changement de lot. Les garder ne le casse
 * qu'à l'ouverture d'un lot neuf.
 */
export const stickyLots = () => process.env.HARNESS_STICKY_LOTS !== "0";

export type KitSessions = Map<string, KitSession>;

/**
 * La session d'où part l'appel d'outil en cours. Les outils de l'ancien moteur
 * en ont besoin pour connaître LEUR run (approbations, timeline, conversation,
 * personne qui pilote le tour) : chaque appel s'exécute dans cette portée.
 */
export const toolCallScope = new AsyncLocalStorage<{ sessionID: string; agent: string; callId?: string }>();

/** Les outils natifs de Claude Code du lot « fichiers ». */
export const NATIVE_FILES = ["Read", "Write", "Edit", "Glob"];
/** L'outil des sous-agents de Claude Code (selon la version : Agent ou Task). */
export const NATIVE_AGENT = ["Agent", "Task"];
const KIT_CORE = ["grep", "open_lot", "build_context", "context_page", "remember", "read_tool_output", "todowrite", "question", "skill"];
const SPECIALIST_CORE = ["grep", "build_context", "context_page", "todowrite", "skill"];

/** Les agents livrés avec Claude Code : retirés, les spécialistes FounderOS prennent leur place. */
export const BUILTIN_SUBAGENTS = ["claude", "claude-code-guide", "Explore", "general-purpose", "Plan", "statusline-setup", "fork"];

/** Une question de l'agent à la personne (l'outil question). */
export interface KitQuestion {
  callId: string;
  question: string;
  options: string[];
  multiple: boolean;
}

/** Ce que l'outillage d'un agent garde d'une session à l'autre. */
export interface PreparedKit {
  /** Le texte « Tes outils » du prompt de l'agent. */
  guidance: string;
  /** Tous les outils FounderOS (noyau compris). */
  tools: KitTool[];
  specialists: ActiveSpecialist[];
  /** Les anciens outils qu'aucun outil ne sert (à signaler). */
  uncovered: string[];
  /** Les lots qui ont au moins un outil chez cet agent. */
  lots: Array<{ id: LotId; summary: string; tools: string[] }>;
  kit: Kit;
  grepTypes: GrepType[];
  contextTypes: string[];
}

/** Les lots qui ont au moins un outil chez cet agent, avec leurs outils. */
function lotsOf(tools: KitTool[]) {
  return LOTS
    .map((l) => ({ ...l, tools: l.id === "fichiers" ? NATIVE_FILES : tools.filter((t) => t.lot === l.id).map((t) => t.name) }))
    .filter((l) => l.tools.length > 0);
}

export function kitGuidance(tools: KitTool[], specialists: ActiveSpecialist[], contextTypes: string[], grepTypes: string[] = []): string {
  const lots = lotsOf(tools);
  const aliases = legacyAliases(tools);
  return [
    ...(grepTypes.length
      ? ["Pour savoir quelque chose, cherche D'ABORD avec grep, comme un développeur dans un dépôt : un ou plusieurs grep avec les mots-clés de la demande et des mots voisins (synonymes, sigles, noms propres, forme courte d'un mot). Chaque source trouvée a un identifiant (g1, g2…), son type et son chemin. Lis ensuite ce qui compte avec build_context(from=[…]). La recherche sémantique (build_context avec query et types) vient en complément, quand grep ne trouve rien."]
      : []),
    "Toujours disponibles :",
    ...(grepTypes.length ? [`- grep : chercher par mots-clés, phrase ou regex dans la base (${grepTypes.join(", ")}).`] : []),
    `- build_context : lire les sources trouvées par grep (from), ou une recherche sémantique (types : ${contextTypes.join(", ")}). Rend un index par type ; lis les morceaux avec context_page.`,
    "- context_page : lire les morceaux trouvés (ids, ou type et page) ; keep les garde pour la suite du travail, drop les retire.",
    "- remember : enregistrer un fait, une préférence, une connaissance d'équipe ou du graphe.",
    "- todowrite : ta liste de tâches, à tenir à jour. question : demander à la personne quand tu ne peux vraiment pas avancer sans elle.",
    "- skill : charger le mode d'emploi d'un de tes skills.",
    ...(specialists.length
      ? [`- Agent : confier UNE tâche délimitée à un spécialiste (subagent_type = son nom), qui ne voit que ta consigne et ses outils. Donne-lui toutes les données utiles. Spécialistes : ${specialists.map((s) => `${s.id} (${s.description})`).join(" ; ")}.`]
      : []),
    "- read_tool_output : relire en entier une sortie coupée ou retirée du contexte (référence o-…), par tranche ou par mots-clés.",
    stickyLots()
      ? "- open_lot : ouvrir un lot d'outils. Un lot ouvert le reste pour la suite du travail : n'ouvre que ceux dont tu as besoin."
      : "- open_lot : ouvrir un lot d'outils. Un seul lot ouvert à la fois : ouvre celui dont tu as besoin, appelle son outil ; si ce n'est pas le bon, ouvre-en un autre.",
    "Lots :",
    ...lots.map((l) => `  - ${l.id} : ${l.summary} (${l.tools.join(", ")})`),
    ...(aliases.length
      ? ["Tes consignes, doctrines et skills citent parfois d'anciens noms d'outils ; voici l'outil à appeler à la place :", aliases.join(" ; ")]
      : []),
  ].join("\n");
}

/** La description de l'outil Agent : les spécialistes de l'agent, en français. */
export function agentToolDescription(specialists: ActiveSpecialist[]): string | null {
  if (!specialists.length) return null;
  return [
    "Confier UNE tâche délimitée à un spécialiste, qui travaille seul avec ses outils et rend un compte rendu.",
    "Il ne voit que ta consigne : donne-lui toutes les données utiles (identifiants g1, chemins, URL, contraintes).",
    "subagent_type : le spécialiste ; description : 3 à 5 mots ; prompt : la consigne complète.",
    "Spécialistes :",
    ...specialists.map((s) => `- ${s.id} : ${s.description}`),
  ].join("\n");
}

/** L'outillage d'un agent, construit une fois par agent (et rafraîchi avec son profil). */
export function prepareKit(kit: Kit): PreparedKit {
  const tools = buildKitTools(kit.legacy, { isOrchestrator: kit.isOrchestrator });
  const specialists = activeSpecialists(tools, kit.skills);
  const contextTypes = availableContextTypes(kit.legacy).map((t) => t.id);
  const grepTypes: GrepType[] = kit.search ? grepTypesFor(kit.legacy.defs.map((d) => d.name)) : [];
  const lots = lotsOf(tools);

  const core: KitTool[] = [
    {
      name: "open_lot", lot: null,
      description: `${stickyLots() ? "Ouvre un lot d'outils : ses outils deviennent appelables et le restent." : "Ouvre un lot d'outils : ses outils deviennent appelables, ceux de l'autre lot se ferment."}\n${lots.map((l) => `- ${l.id} : ${l.summary}`).join("\n")}`,
      input: {
        type: "object",
        properties: { lot: { type: "string", enum: lots.map((l) => l.id) } },
        required: ["lot"], additionalProperties: false,
      },
      run: async () => "",
    },
    {
      name: "build_context", lot: null,
      description:
        "Construire le contexte, de deux façons :\n" +
        "- from : relire les sources trouvées par grep (g1, g2…), dont tu connais le type et le chemin ; whole=true relit le document, la conversation ou l'entité entière. C'est le chemin principal.\n" +
        "- query et types : une recherche sémantique, en complément quand grep ne trouve rien.\n" +
        "Le résultat est rangé par type dans des balises (<documents>, <memory>…) : le texte s'il est court, un index sinon. Types sémantiques :\n" +
        availableContextTypes(kit.legacy).map((t) => `- ${t.id} : ${t.description}`).join("\n"),
      input: {
        type: "object",
        properties: {
          from: { type: "array", items: { type: "string" }, description: "Les sources rendues par grep (g1, g2…)." },
          whole: { type: "boolean", description: "Avec from : relire tout le document, la conversation ou l'entité." },
          query: { type: "string", description: "Recherche sémantique : des mots-clés, un nom, une question." },
          types: { type: "array", items: { type: "string", enum: contextTypes }, description: "Recherche sémantique : les types à lire." },
          limit: { type: "number", description: "Résultats par type (défaut 6, max 20)." },
          filter: { type: "object", description: "Précisions propres à un type : table → { table, columns, filters, order_by } ; documents → { collection_id } ; facts → { kind }." },
        },
        additionalProperties: false,
      },
      run: async () => "",
    },
    {
      name: "context_page", lot: null,
      description:
        "Lire progressivement le contexte trouvé par build_context : des morceaux par identifiant, ou un type page par page. " +
        "keep garde des morceaux pour toute la suite du travail (ils reviennent à chaque étape dans <working_context>) ; drop les retire.",
      input: {
        type: "object",
        properties: {
          ids: { type: "array", items: { type: "string" }, description: "Les morceaux à lire (c1, c2…)." },
          type: { type: "string", description: "Lire tous les morceaux d'un type, page par page." },
          page: { type: "number", description: "La page (avec type), à partir de 1." },
          keep: { type: "array", items: { type: "string" }, description: "Les morceaux à garder." },
          drop: { type: "array", items: { type: "string" }, description: "Les morceaux à ne plus garder." },
        },
        additionalProperties: false,
      },
      run: async () => "",
    },
    {
      name: "todowrite", lot: null,
      description: "Ta liste de tâches pour ce travail : envoie la liste ENTIÈRE à chaque fois, chaque tâche avec son état (pending, in_progress, completed, cancelled). Une seule tâche in_progress à la fois.",
      input: {
        type: "object",
        properties: {
          todos: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                content: { type: "string", description: "La tâche, en une phrase." },
                status: { type: "string", enum: ["pending", "in_progress", "completed", "cancelled"] },
              },
              required: ["content", "status"],
            },
          },
        },
        required: ["todos"], additionalProperties: false,
      },
      run: async (args) => `Liste de tâches à jour (${Array.isArray(args.todos) ? args.todos.length : 0} tâche(s)).`,
    },
    {
      name: "question", lot: null,
      description: "Poser UNE question à la personne quand tu ne peux vraiment pas avancer sans elle. Le travail s'arrête jusqu'à sa réponse : ne l'utilise pas pour une confirmation de routine.",
      input: {
        type: "object",
        properties: {
          question: { type: "string", description: "La question, claire et autoportante." },
          options: { type: "array", items: { type: "string" }, description: "Des réponses possibles, si elles sont connues." },
          multiple: { type: "boolean", description: "Plusieurs options peuvent être choisies." },
        },
        required: ["question"], additionalProperties: false,
      },
      run: async () => "",
    },
  ];
  if (kit.skills.some((k) => k.instructions)) {
    core.push({
      name: "skill", lot: null,
      description: `Charger le mode d'emploi d'un de tes skills.\n${kit.skills.filter((k) => k.instructions).map((k) => `- ${k.slug} : ${k.description ?? k.name}`).join("\n")}`,
      input: {
        type: "object",
        properties: { name: { type: "string", enum: kit.skills.filter((k) => k.instructions).map((k) => k.slug) } },
        required: ["name"], additionalProperties: false,
      },
      run: async (args) => {
        const k = kit.skills.find((s) => s.slug === args.name || s.name === args.name);
        return k?.instructions ? `# Skill ${k.name}\n\n${k.instructions}` : `ERROR: skill inconnu. Skills : ${kit.skills.map((s) => s.slug).join(", ")}.`;
      },
    });
  }
  if (kit.search && grepTypes.length) {
    core.unshift({
      name: "grep", lot: null,
      description:
        "Chercher dans la base de connaissances par mots-clés, comme un grep dans un dépôt. Commence toujours par là. " +
        "Lance-en plusieurs si besoin : les mots de la demande, puis des mots voisins (synonymes, sigles, noms propres, forme courte : « factur » trouve facture et facturation). " +
        "Rend les lignes qui correspondent, avec leur source (g1, g2…), son type et son chemin ; lis-les ensuite avec build_context(from=[…]).\n" +
        grepTypes.map((t) => `- ${t} : ${GREP_TYPE_DOC[t]}`).join("\n"),
      input: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Les mots-clés séparés par des espaces, une phrase, ou une expression régulière." },
          mode: { type: "string", enum: ["any", "all", "phrase", "regex"], description: "any (défaut) : un des mots au moins, les sources qui en ont le plus d'abord. all : tous les mots. phrase : la suite exacte. regex : expression régulière, en minuscules et sans accents." },
          types: { type: "array", items: { type: "string", enum: [...grepTypes] }, description: "Où chercher (défaut : partout)." },
          path: { type: "string", description: "Limiter à un chemin, à la manière d'un glob : documents/contrats/*, facts/customer/**." },
          output: { type: "string", enum: ["content", "sources", "count"], description: "content (défaut) : les lignes trouvées. sources : une ligne par source. count : combien, par type et par chemin." },
          context: { type: "number", description: "Lignes autour de chaque ligne trouvée (défaut 1, max 5)." },
          limit: { type: "number", description: "Sources rendues (défaut 15, max 50)." },
          offset: { type: "number", description: "Pour la suite des résultats." },
        },
        required: ["pattern"], additionalProperties: false,
      },
      run: async () => "",
    });
  }
  const kinds = Object.entries(MEMORY_KINDS).filter(([, k]) => kit.legacy.defs.some((d) => d.name === k.legacy));
  if (kinds.length) {
    core.push({
      name: "remember", lot: null,
      description: `Enregistrer quelque chose de durable. Une seule chose par appel, une phrase autoportante.\n${kinds.map(([id, k]) => `- ${id} : ${k.description}`).join("\n")}`,
      input: {
        type: "object",
        properties: {
          kind: { type: "string", enum: kinds.map(([id]) => id) },
          content: { type: "string", description: "Ce qu'il faut retenir (fact, preference, team)." },
          importance: { type: "number", description: "fact : 1 à 5." },
          topic: { type: "string", description: "preference : le sujet (langue, ton, format…)." },
          replaces: { type: "string", description: "preference : le texte exact d'une préférence qu'elle remplace." },
          remove: { type: "boolean", description: "preference : retirer la préférence donnée dans content." },
          entities: { type: "array", items: { type: "object" }, description: "knowledge : [{ name, kind, summary, facts: [{ statement }] }]." },
          relations: { type: "array", items: { type: "object" }, description: "knowledge : les liens entre entités." },
        },
        required: ["kind"], additionalProperties: false,
      },
      run: async (args, signal) => {
        const k = MEMORY_KINDS[String(args.kind)];
        if (!k) return `ERROR: kind = ${kinds.map(([id]) => id).join(" | ")}.`;
        const a = k.args(args);
        return typeof a === "string" ? `ERROR: ${a}` : kit.legacy.run(k.legacy, a, signal);
      },
    });
  }
  core.push({ name: READ_OUTPUT_TOOL.name, lot: null, description: READ_OUTPUT_TOOL.description, input: READ_OUTPUT_TOOL.input as never, run: async () => "" });
  const all = [...core, ...tools];
  return {
    guidance: kitGuidance(tools, specialists, contextTypes, grepTypes),
    tools: all, specialists, uncovered: uncovered(kit.legacy), lots, kit, grepTypes, contextTypes,
  };
}

/** Ce qu'une session sait de chaque appel (rempli par le hook PreToolUse d'engine.ts). */
export interface CallInfo {
  /** Les arguments complets (le schéma souple du serveur MCP en retire les clés non déclarées). */
  args: Record<string, unknown>;
  /** Le spécialiste qui appelle, ou null : l'agent principal. */
  agent: string | null;
}

export interface SessionKitOptions {
  sessionId: string;
  sessions: KitSessions;
  calls: Map<string, CallInfo>;
  outputs?: OutputStore;
  /** Pas de personne pour répondre : l'outil question est refusé. */
  unattended?: boolean;
  /** L'agent pose une question : le pont arrête le tour, le run attend la réponse. */
  onQuestion?: (q: KitQuestion) => Promise<void> | void;
}

/** Un schéma souple : une clé par propriété déclarée (les vrais schémas passent par la passerelle). */
function looseShape(input: Record<string, unknown>): Record<string, z.ZodTypeAny> {
  const props = (input?.properties ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(props).map((k) => [k, z.any().optional()]));
}

const text = (content: string) => ({ content: [{ type: "text" as const, text: content }] });

export function kitSession(sessions: KitSessions, id: string): KitSession {
  let s = sessions.get(id);
  if (!s) {
    sessions.set(id, (s = { lot: null, opened: [], context: newContextState() }));
    while (sessions.size > 512) sessions.delete(sessions.keys().next().value as string);
  }
  return s;
}

/** Les outils que l'agent principal voit dans cette session (noms courts). */
export function visibleTools(prepared: PreparedKit, s: KitSession): Set<string> {
  const open = stickyLots() ? prepared.lots.filter((l) => s.opened.includes(l.id)) : prepared.lots.filter((l) => l.id === s.lot);
  return new Set([
    ...KIT_CORE, ...(prepared.specialists.length ? NATIVE_AGENT : []),
    ...open.flatMap((l) => l.tools),
  ]);
}

/** Les vrais schémas des outils FounderOS (noms courts), posés par la passerelle. */
export function toolSchemas(prepared: PreparedKit): Map<string, { description: string; input: Record<string, unknown> }> {
  return new Map(prepared.tools.map((t) => [t.name, { description: t.description, input: t.input }]));
}

/** Le contexte de travail épinglé de la session, ou null. */
export const sessionPinned = (s: KitSession): string | null => pinnedBlock(s.context);

/** Les spécialistes en sous-agents du SDK. */
export function specialistAgents(prepared: PreparedKit): Record<string, AgentDefinition> {
  const skillLine = (slug: string) => {
    const k = prepared.kit.skills.find((x) => x.slug === slug);
    return k?.instructions ? `- ${k.slug} : ${k.description ?? k.name}` : null;
  };
  return Object.fromEntries(prepared.specialists.map((s) => {
    const skills = s.skills.map(skillLine).filter((x): x is string => !!x);
    const def: AgentDefinition = {
      description: s.description,
      prompt: [
        specialistSystem(s, prepared.kit.agentName),
        ...(skills.length ? ["", "Tes skills (charge le mode d'emploi avec l'outil skill) :", ...skills] : []),
      ].join("\n"),
      tools: [...SPECIALIST_CORE.filter((n) => n !== "skill" || skills.length), ...s.available].map(mcpName),
      model: "inherit",
      background: false,
    };
    return [s.id, def];
  }));
}

/** Le serveur MCP d'une session : tous les outils FounderOS, exécutés dans leur portée. */
export function sessionToolServer(prepared: PreparedKit, opts: SessionKitOptions) {
  const kit = prepared.kit;
  const s = kitSession(opts.sessions, opts.sessionId);
  const byName = new Map(prepared.tools.map((t) => [t.name, t]));
  const specialistOf = (id: string | null) => (id ? prepared.specialists.find((x) => x.id === id) : undefined);

  const run = async (t: KitTool, loose: Record<string, unknown>, extra: unknown): Promise<string> => {
    const meta = ((extra as { _meta?: Record<string, unknown> } | undefined)?._meta ?? {}) as Record<string, unknown>;
    const callId = typeof meta["claudecode/toolUseId"] === "string" ? String(meta["claudecode/toolUseId"]) : "";
    const info = callId ? opts.calls.get(callId) : undefined;
    if (callId) opts.calls.delete(callId);
    const args = info?.args ?? loose ?? {};
    const spec = specialistOf(info?.agent ?? null);
    const signal = (extra as { signal?: AbortSignal } | undefined)?.signal;
    // Un outil hors de la vue de l'appelant n'est pas exécuté.
    if (spec && !SPECIALIST_CORE.includes(t.name) && !spec.available.includes(t.name)) {
      return `ERROR: ${t.name} n'est pas un outil du spécialiste ${spec.id}.`;
    }
    if (!spec && t.lot && !visibleTools(prepared, s).has(t.name)) {
      return `ERROR: ${t.name} est dans le lot ${t.lot}, qui n'est pas ouvert. Ouvre-le avec open_lot(lot="${t.lot}").`;
    }
    return toolCallScope.run({ sessionID: opts.sessionId, agent: spec?.id ?? "founderos", callId: callId || undefined }, async () => {
      switch (t.name) {
        case "open_lot": {
          const lot = prepared.lots.find((l) => l.id === args.lot);
          if (!lot) return `ERROR: lot inconnu. Lots : ${prepared.lots.map((l) => l.id).join(", ")}.`;
          s.lot = lot.id;
          if (!s.opened.includes(lot.id)) s.opened.push(lot.id);
          const lines = lot.tools.map((n) => {
            const kt = byName.get(n);
            return `- ${n}${kt ? ` : ${kt.description.split("\n")[0]}` : ""}`;
          });
          return `Lot ${lot.id} ouvert${stickyLots() ? " (il le reste pour la suite)" : ""}. Appelables maintenant :\n${lines.join("\n")}`;
        }
        case "grep": {
          const allowed = spec ? prepared.grepTypes.filter((x) => spec.contextTypes.includes(x)) : prepared.grepTypes;
          if (!allowed.length || !kit.search) return `ERROR: ${spec ? `le spécialiste ${spec.id}` : "cet agent"} ne cherche pas dans la base.`;
          return grep(kit.search, s.context, args as never, allowed);
        }
        case "build_context": {
          const types = Array.isArray(args.types) ? args.types.map(String) : [];
          const from = Array.isArray(args.from) ? args.from.map(String) : [];
          if (spec) {
            const refused = types.filter((x) => !spec.contextTypes.includes(x));
            if (refused.length) return `ERROR: types hors du métier de ${spec.id} : ${refused.join(", ")}. Permis : ${spec.contextTypes.join(", ")}.`;
            const foreign = from.filter((h) => { const hit = s.context.hits.get(h); return hit && !spec.contextTypes.includes(hit.type); });
            if (foreign.length) return `ERROR: sources hors du métier de ${spec.id} : ${foreign.join(", ")}.`;
          }
          return buildContext(kit.legacy, s.context, { ...args, types, from } as never, signal, kit.search);
        }
        case "context_page":
          return contextPage(s.context, args as never);
        case "read_tool_output": {
          if (!opts.outputs) return "ERROR: les sorties conservées ne sont pas disponibles ici.";
          return opts.outputs.read(String(args.ref ?? ""), {
            offset: Number(args.offset) || 0, limit: Number(args.limit) || undefined, query: args.query ? String(args.query) : undefined,
          });
        }
        case "skill": {
          // Un spécialiste ne charge que ses skills.
          if (spec && !spec.skills.includes(String(args.name ?? ""))) return `ERROR: skill inconnu. Tes skills : ${spec.skills.join(", ") || "aucun"}.`;
          return t.run(args, signal);
        }
        case "question": {
          if (opts.unattended || spec) return "ERROR: personne ne peut répondre ici. Décide toi-même avec ce que tu sais, et dis dans ta réponse ce que tu as supposé.";
          const q: KitQuestion = {
            callId, question: String(args.question ?? "").trim() || "J'ai besoin d'une précision pour continuer.",
            options: Array.isArray(args.options) ? args.options.map(String).filter(Boolean).slice(0, 8) : [],
            multiple: args.multiple === true,
          };
          await opts.onQuestion?.(q);
          return "Question transmise à la personne. Arrête-toi ici : sa réponse arrivera dans un prochain message.";
        }
        default:
          return t.run(args, signal);
      }
    });
  };

  const defs = prepared.tools.map((t) => tool(t.name, t.description.split("\n")[0]!.slice(0, 300), looseShape(t.input), async (loose, extra) => {
    try {
      return text(await run(t, loose as Record<string, unknown>, extra));
    } catch (e) {
      return text(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, { alwaysLoad: true }));
  return createSdkMcpServer({ name: KIT_SERVER, tools: defs, alwaysLoad: true });
}

// La genèse d'un projet : d'une phrase à un projet complet, avec le moins
// possible de questions.
//
//   « Je veux une équipe qui répond aux tickets Intercom en moins d'une heure
//     et me fait un point chaque vendredi »
//      → planProject : le nom du projet et de son espace, l'équipe d'agents
//        (designTeam, l'architecte de Teamz), la machine si le travail en
//        demande une, les apps à brancher, et les HYPOTHÈSES prises à la place
//        de la personne ;
//      → le front construit ensuite, étape par étape et sous les yeux de la
//        personne : projet, espace, équipe et ses lots (deployTeam), machine,
//        première mission.
//
// Le principe : ne pas faire attendre la personne pour une réponse. Chaque
// question a une réponse par défaut, retenue d'emblée ; le plan est construit
// dessus et la personne ne corrige que si elle le veut. Sans modèle disponible
// (quota, clé), le plan vient du catalogue de Teamz et d'heuristiques, sans
// question.

import type { SupabaseClient } from "@supabase/supabase-js";
import { callAi, safeParseJson } from "./ai.ts";
import { logLlmUsage } from "./llm-tracking.ts";
import { cheapModel, cheapProvider } from "./model-router.ts";
import { designTeam, type DesignResult } from "./team-architect.ts";
import type { TeamBlueprint } from "./teamz.ts";

export interface GenesisQuestion {
  id: string;
  question: string;
  options: string[];
  /** La réponse retenue tant que la personne n'en choisit pas une autre. */
  default: string;
  why: string;
}

export interface GenesisMachine {
  needed: boolean;
  /** Un preset de backend/src/machines/catalog.ts. */
  preset: string | null;
  name: string;
  why: string;
}

export interface GenesisPlan {
  project: { name: string; description: string };
  service: { name: string };
  machine: GenesisMachine;
  questions: GenesisQuestion[];
  assumptions: string[];
}

export interface GenesisResult extends GenesisPlan, DesignResult {}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v : "").replace(/\s+/g, " ").trim().slice(0, max);

// ── La machine : seulement si le travail en demande une ──────────────────────

const MACHINE_RULES: Array<{ preset: string; name: string; why: string; tools?: string[]; words: RegExp }> = [
  {
    preset: "preset-appsec", name: "Poste sécurité", why: "audit de code et de dépendances",
    tools: ["security_scan"], words: /pentest|vuln[ée]rab|\bcve\b|audit de code|audit de s[ée]curit|test d.intrusion/i,
  },
  {
    preset: "preset-dev-web", name: "Poste de développement", why: "écrire et tester du code",
    tools: ["vibe_code"], words: /\bcode\b|coder|d[ée]velopp|d[ée]p[ôo]t|github|gitlab|pull request|application web|site web|front-?end|back-?end/i,
  },
  {
    preset: "preset-data", name: "Poste d'analyse", why: "analyser des données (SQL, notebooks)",
    words: /donn[ée]es|\bdata\b|analys|\bsql\b|\bcsv\b|excel|statistique|tableau de bord|reporting|kpi/i,
  },
  {
    preset: "preset-ops", name: "Poste ops", why: "agir sur l'infrastructure et le cloud",
    words: /infra|cloud|kubernetes|\bk8s\b|serveur|devops|\bops\b|d[ée]ploiement|terraform|ansible/i,
  },
  {
    preset: "preset-docs", name: "Poste documents", why: "convertir et lire des documents (PDF, OCR)",
    words: /\bpdf\b|\bocr\b|scann|factures? fournisseurs?|documents? papier/i,
  },
];

/**
 * La machine qu'il faut à ce travail : un outil qui exécute (coder, auditer du
 * code) ou une demande qui le dit. Une machine se construit sur Docker et
 * consomme : un support client qui teste un parcours n'en a pas besoin.
 */
export function machineFor(brief: string, bp: Pick<TeamBlueprint, "members">): GenesisMachine {
  const kinds = new Set<string>(bp.members.flatMap((m) => m.tools.map((t) => t.kind)));
  for (const r of MACHINE_RULES) {
    if ((r.tools ?? []).some((k) => kinds.has(k)) || r.words.test(brief)) {
      return { needed: true, preset: r.preset, name: r.name, why: `Les agents en ont besoin pour ${r.why}.` };
    }
  }
  return { needed: false, preset: null, name: "", why: "Ce travail se fait avec des applications et le web : pas de machine à créer." };
}

/** Un nom court tiré de la demande, quand le modèle n'en donne pas. */
function nameFromBrief(brief: string, fallback: string): string {
  const words = brief.replace(/[«»"'.,;:!?()]/g, " ").split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
  const name = words.map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase())).join(" ");
  return (name || fallback).slice(0, 60);
}

/** Le plan sans modèle : l'équipe en donne le nom, la demande le reste. */
export function fallbackPlan(brief: string, bp: TeamBlueprint): GenesisPlan {
  const assumptions = [
    `Une équipe de ${bp.members.length} agents, animée par ${bp.members.find((m) => m.lead)?.name ?? bp.members[0]?.name ?? "son animateur"}.`,
    "Toute action qui sort de la plateforme (envoyer, publier, payer, supprimer) attend votre validation.",
  ];
  if (bp.routines.length) assumptions.push(`${bp.routines.length} routine${bp.routines.length > 1 ? "s" : ""} planifiée${bp.routines.length > 1 ? "s" : ""}, à l'heure de Paris.`);
  return {
    project: { name: (bp.name || nameFromBrief(brief, "Nouveau projet")).slice(0, 60), description: str(bp.mission, 280) || str(brief, 280) },
    service: { name: (bp.name || "Espace principal").slice(0, 60) },
    machine: machineFor(brief, bp),
    questions: [],
    assumptions,
  };
}

/** La sortie du modèle, bornée : une entrée non fiable. */
export function normalizePlan(raw: unknown, brief: string, bp: TeamBlueprint): GenesisPlan {
  const base = fallbackPlan(brief, bp);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const questions: GenesisQuestion[] = [];
  for (const [i, q] of (Array.isArray(r.questions) ? r.questions : []).slice(0, 2).entries()) {
    const o = (q ?? {}) as Record<string, unknown>;
    const options = (Array.isArray(o.options) ? o.options : []).map((x) => str(x, 60)).filter(Boolean).slice(0, 4);
    const question = str(o.question, 200);
    if (!question || options.length < 2) continue;
    const def = str(o.default, 60);
    questions.push({
      id: `q${i + 1}`, question, options,
      default: options.includes(def) ? def : options[0],
      why: str(o.why, 200),
    });
  }
  const assumptions = (Array.isArray(r.assumptions) ? r.assumptions : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 4);
  return {
    project: {
      name: str(r.project_name, 60) || base.project.name,
      description: str(r.summary, 280) || base.project.description,
    },
    service: { name: str(r.service_name, 60) || base.service.name },
    machine: base.machine,
    questions,
    assumptions: assumptions.length ? [...assumptions, ...base.assumptions.slice(1, 2)] : base.assumptions,
  };
}

const PLANNER_SYSTEM = [
  "Tu prépares un PROJET sur une plateforme d'agents IA, à partir de la demande d'une personne. Une autre étape conçoit l'équipe d'agents ; toi, tu nommes et tu cadres, en demandant le MOINS POSSIBLE à la personne.",
  "Rends un objet JSON :",
  '{"project_name":"2 à 4 mots","service_name":"le nom de l\'espace de travail, 1 à 3 mots (ex. Support client)","summary":"une phrase : ce que le projet accomplit",',
  '"assumptions":["2 à 4 hypothèses concrètes que tu prends à la place de la personne (outil, fréquence, ton, périmètre)"],',
  '"questions":[{"question":"…","options":["2 à 4 réponses courtes"],"default":"l\'option que tu retiens si elle ne répond pas","why":"ce que la réponse change"}]}',
  "QUESTIONS : 0 par défaut. Au plus 2, et seulement si la réponse change vraiment l'équipe ou ses outils (ex. Zendesk ou Intercom ?). Jamais une question dont une hypothèse raisonnable suffit. Ne repose jamais une question déjà répondue.",
  "Tout en français.",
].join("\n");

export interface PlanInput {
  admin: SupabaseClient;
  workspaceId: string;
  brief: string;
  /** Les réponses déjà données, et les corrections tapées par la personne. */
  answers?: Array<{ question: string; answer: string }>;
}

/** Le texte complet de la demande : la phrase, puis ce qui a été précisé. */
export function fullBrief(brief: string, answers: PlanInput["answers"] = []): string {
  const lines = (answers ?? []).filter((a) => a.answer?.trim()).map((a) => `- ${a.question ? `${a.question} → ` : ""}${a.answer.trim()}`);
  return lines.length ? `${brief.trim()}\n\nPrécisions :\n${lines.join("\n")}` : brief.trim();
}

async function planner(input: PlanInput, brief: string): Promise<unknown | null> {
  try {
    const res = await callAi({
      task: "json_extraction", jsonMode: true, provider: cheapProvider(), model: cheapModel(),
      systemPrompt: PLANNER_SYSTEM, userPrompt: brief, maxTokens: 900, temperature: 0.3,
    });
    await logLlmUsage({
      workspace_id: input.workspaceId, project_id: null,
      provider: res.provider, model: res.model, task: "json_extraction", feature: "project-genesis", usage: res.usage,
    }).catch(() => {});
    return safeParseJson(res.content);
  } catch {
    return null;
  }
}

/**
 * Le plan d'un projet : l'équipe et le cadrage, conçus en parallèle. L'équipe
 * vient de l'architecte de Teamz (ou de son catalogue sans modèle) ; le
 * cadrage du planificateur (ou des heuristiques).
 */
export async function planProject(input: PlanInput): Promise<GenesisResult> {
  const brief = fullBrief(input.brief, input.answers).slice(0, 2400);
  const [design, raw] = await Promise.all([
    designTeam({ admin: input.admin, workspaceId: input.workspaceId, projectId: null as never, brief }),
    planner(input, brief),
  ]);
  const plan = raw ? normalizePlan(raw, brief, design.blueprint) : fallbackPlan(brief, design.blueprint);
  // Une question déjà répondue ne revient pas.
  const asked = new Set((input.answers ?? []).map((a) => a.question.trim().toLowerCase()));
  plan.questions = plan.questions.filter((q) => !asked.has(q.question.trim().toLowerCase()));
  return { ...plan, ...design };
}

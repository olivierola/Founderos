// Les garde-fous d'un run sur le harnais (aiops_guardrails, 0259 ; pools 0291) :
// les mêmes passes que l'ancien moteur, aux mêmes endroits.
//
//   prompt       la demande, avant que le run ne parte : un blocage le fait
//                échouer avec un incident, sans appeler le modèle.
//   tool_call    l'appel d'outil, avant son exécution : un blocage rend une
//                ERROR au modèle, l'outil ne part jamais.
//   tool_result  le résultat, avant qu'il n'atteigne le modèle : un blocage le
//                remplace par une ERROR.
//
// Deux passes : l'expression régulière (ce qui s'écrit), partout, et le
// jugement sémantique (ce qui se comprend, si l'usage est allumé). Une panne de
// chargement vaut « aucun garde-fou », pas un run cassé.
//
// Le jugement sémantique part vers un classifieur externe (Jev) et se fait
// AVANT l'outil : jusqu'au 24/11/2026 il portait sur chaque appel et chaque
// résultat (4 779 jugements en deux semaines pour 623 appels de travail des
// agents). Il ne porte plus que sur ce qui compte (judgePlan) :
//   - la demande d'un run ;
//   - un appel qui AGIT (écrire, envoyer, exécuter…), pas une lecture ;
//   - un résultat venu de L'EXTÉRIEUR (web, serveurs MCP, applications
//     connectées), là où une injection peut entrer. Le résultat d'une lecture
//     interne (mémoire, connaissances, tâches) ne quitte plus la plateforme.
// GUARDRAILS_JUDGE=all rétablit le jugement de tout. Les verdicts sont gardés
// dix minutes : un même texte sous les mêmes règles n'est pas rejugé.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  checkGuardrails, judgeGuardrails, loadGuardrails, mergeViolations, strongestEnforcement,
  type GuardrailRow, type GuardrailScope, type GuardrailViolation,
} from "../edge/_shared/guardrails.ts";
import { recordGuardrailIncident } from "../edge/_shared/governance-incidents.ts";
import { loadPoolScope } from "../edge/_shared/resource-pools.ts";
import { quiet, quietAs, dbQuiet } from "./quiet.ts";

export interface GuardAgent {
  id: string;
  workspace_id: string;
  project_id: string;
  service_dashboard_id?: string | null;
}

/** Les garde-fous qui s'appliquent à un agent : ceux de l'espace pour son équipe, plus ceux de ses pools. */
export async function loadAgentGuardrails(admin: SupabaseClient, agent: GuardAgent): Promise<GuardrailRow[]> {
  try {
    const scope = await loadPoolScope(admin, agent.id).catch(quietAs("harness/guard", null));
    return await loadGuardrails(admin as never, agent.workspace_id, agent.project_id, {
      teamId: agent.service_dashboard_id ?? null, surface: "internal",
      extraIds: scope ? [...scope.guardrails] : undefined,
    });
  } catch {
    return [];
  }
}

/** Le nom d'un outil qui ne fait que lire (knowledge_search, list_artifacts, recall_findings…). */
const READ_LIKE = /(^|_)(search|list|get|read|find|query|lookup|describe|show|grep|glob|inspect|count|view|recall|explore)(_|$)|^(build_context|machine_info|process_logs|my_resources)$/i;
/**
 * Les outils de conduite du tour et de brouillon : ni action sur le monde, ni
 * donnée qui entre. Les blocs d'un rapport sont un brouillon interne ; c'est sa
 * publication (report_publish, publish_artifact, create_deliverable) qui est jugée.
 */
const STEERING = new Set([
  "todowrite", "update_todos", "question", "ask_user", "say", "render_ui", "use_skill", "use_procedure", "read_skill_file",
  "load_toolset", "need_tools", "skill", "read_tool_output", "report_add_block", "add_block", "report_section", "report_open", "request_report",
]);
/** Ce qui fait entrer du texte de l'extérieur : web, navigateur, serveurs MCP, applications connectées (use_gmail…). */
const EXTERNAL = /^(mcp_|web|http|read_url|browse|download|deep_research|sandbox_browser|user_browser|team_browser|composio|connector|app_|fetch|use_)/i;
/** Une action Composio (GMAIL_FETCH_EMAILS…) : toujours une application extérieure. */
const COMPOSIO_ACTION = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/;

/**
 * Quand le jugement sémantique s'applique à un outil (le filtre par expression,
 * toujours). Un outil extérieur est jugé dans les deux sens : ce qui sort (une
 * requête web peut emporter une donnée) et ce qui entre (une injection).
 */
export function judgePlan(name: string, mode = process.env.GUARDRAILS_JUDGE): { call: boolean; result: boolean } {
  if (String(mode ?? "").toLowerCase() === "all") return { call: true, result: true };
  if (STEERING.has(name)) return { call: false, result: false };
  const external = EXTERNAL.test(name) || COMPOSIO_ACTION.test(name);
  return { call: external || !READ_LIKE.test(name), result: external };
}

const VERDICT_TTL_MS = 10 * 60_000;
const verdicts = new Map<string, { at: number; hits: GuardrailViolation[] }>();

/** Le jugement d'un texte, gardé dix minutes pour les mêmes règles. */
async function judgeCached(
  admin: SupabaseClient, agent: GuardAgent, runId: string | null, rows: GuardrailRow[], scope: GuardrailScope, text: string,
): Promise<GuardrailViolation[]> {
  const rules = rows.map((r) => `${r.id}:${r.enforcement}`).sort().join(",");
  const key = createHash("sha256").update(JSON.stringify([agent.workspace_id, scope, rules, text])).digest("hex");
  const hit = verdicts.get(key);
  if (hit && Date.now() - hit.at < VERDICT_TTL_MS) return hit.hits;
  const hits = await judgeGuardrails({ admin: admin as never, workspaceId: agent.workspace_id, projectId: agent.project_id, runId }, rows, scope, text).catch(quietAs("harness/guard", null));
  // Une panne du juge n'est pas un verdict : on ne la garde pas.
  if (hits === null) return [];
  verdicts.set(key, { at: Date.now(), hits });
  while (verdicts.size > 500) verdicts.delete(verdicts.keys().next().value as string);
  return hits;
}

async function evaluate(
  admin: SupabaseClient, agent: GuardAgent, runId: string | null, rows: GuardrailRow[], scope: GuardrailScope, text: string,
  semantic = true,
): Promise<GuardrailViolation[]> {
  if (!rows.length || !text.trim()) return [];
  const local = checkGuardrails(rows, scope, text);
  if (!semantic) return local;
  return mergeViolations(local, await judgeCached(admin, agent, runId, rows, scope, text));
}

async function logHits(admin: SupabaseClient, agent: GuardAgent, runId: string | null, scope: string, hits: GuardrailViolation[], blocked: boolean, tool?: string) {
  if (!runId) return;
  for (const v of hits) {
    await admin.from("internal_agent_run_events").insert({
      run_id: runId, agent_id: agent.id, kind: "guardrail",
      payload: { scope, guardrail: v.title, category: v.category, enforcement: v.enforcement, matched: v.matched, blocked, ...(tool ? { tool } : {}) },
    }).then(dbQuiet("harness/guard"), quiet("harness/guard"));
  }
}

/** La demande d'un run : null si elle passe, sinon le message de refus (incident enregistré). */
export async function guardPrompt(admin: SupabaseClient, agent: GuardAgent, runId: string, text: string, rows?: GuardrailRow[]): Promise<string | null> {
  const g = rows ?? await loadAgentGuardrails(admin, agent);
  const hits = await evaluate(admin, agent, runId, g, "prompt", text);
  if (!hits.length) return null;
  const block = strongestEnforcement(hits) === "block";
  await logHits(admin, agent, runId, "prompt", hits, block);
  if (!block) return null;
  await recordGuardrailIncident(admin as never, agent, runId, hits[0].title, "prompt", hits[0].matched).catch(quiet("harness/guard"));
  return `Demande refusée par le guardrail « ${hits[0].title} »${hits[0].matched ? ` (correspondance : « ${hits[0].matched} »)` : ""}. La consigne enfreint une règle de sécurité de cet espace : reformulez votre demande.`;
}

/** Un appel d'outil : null s'il passe, sinon l'ERROR rendue au modèle (l'outil ne part pas). */
export async function guardToolCall(
  admin: SupabaseClient, agent: GuardAgent, runId: string | null, rows: GuardrailRow[], name: string, args: Record<string, unknown>,
): Promise<string | null> {
  const hits = await evaluate(admin, agent, runId, rows, "tool_call", `${name}\n${JSON.stringify(args ?? {})}`, judgePlan(name).call);
  if (!hits.length) return null;
  const block = strongestEnforcement(hits) === "block";
  await logHits(admin, agent, runId, "tool_call", hits, block, name);
  if (!block) return null;
  if (runId) await recordGuardrailIncident(admin as never, agent, runId, hits[0].title, "tool_call", hits[0].matched).catch(quiet("harness/guard"));
  return `ERROR: Action bloquée par le guardrail « ${hits[0].title} » (${hits[0].matched ? `correspondance : ${hits[0].matched}` : "règle de sécurité"}). Ne la contourne pas avec une variante : fais sans, ou explique à la personne pourquoi elle est nécessaire.`;
}

/**
 * La réponse finale d'un run, avant qu'elle ne sorte (conversation, canal,
 * salle, mission) : les mêmes règles que le résultat d'un outil, jugement
 * sémantique compris (un appel par run). Rend null si elle passe, sinon le
 * texte qui la remplace (incident enregistré).
 */
export async function guardOutput(
  admin: SupabaseClient, agent: GuardAgent, runId: string, text: string, rows?: GuardrailRow[],
): Promise<string | null> {
  const g = rows ?? await loadAgentGuardrails(admin, agent);
  const hits = await evaluate(admin, agent, runId, g, "tool_result", text.slice(0, 8000));
  if (!hits.length) return null;
  const block = strongestEnforcement(hits) === "block";
  await logHits(admin, agent, runId, "output", hits, block);
  if (!block) return null;
  await recordGuardrailIncident(admin as never, agent, runId, hits[0].title, "tool_result", hits[0].matched).catch(quiet("harness/guard"));
  return `⚠️ Réponse retenue par le garde-fou « ${hits[0].title} » : elle enfreint une règle de sécurité de cet espace et n'a pas été transmise. Le détail du travail reste dans la timeline du run.`;
}

/** Le résultat d'un outil : tel quel s'il passe, sinon remplacé par une ERROR. */
export async function guardToolResult(
  admin: SupabaseClient, agent: GuardAgent, runId: string | null, rows: GuardrailRow[], name: string, result: string,
): Promise<string> {
  const hits = await evaluate(admin, agent, runId, rows, "tool_result", result.slice(0, 4000), judgePlan(name).result);
  if (!hits.length) return result;
  const block = strongestEnforcement(hits) === "block";
  await logHits(admin, agent, runId, "tool_result", hits, block, name);
  if (!block) return result;
  if (runId) await recordGuardrailIncident(admin as never, agent, runId, hits[0].title, "tool_result", hits[0].matched).catch(quiet("harness/guard"));
  return `ERROR: Résultat bloqué par le guardrail « ${hits[0].title} » : le contenu renvoyé enfreint une règle de sécurité et n'est pas transmis.`;
}

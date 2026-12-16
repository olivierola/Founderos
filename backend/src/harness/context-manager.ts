// Le contexte de chaque requête d'un agent (docs/harness-opencode/06, repris
// sur le Claude Agent SDK) : ce qui est mis où, ce qui en est retiré, et ce que
// ça pèse. La passerelle (llm-gateway.ts) l'applique à chaque requête de
// l'agent principal, au format de l'API Messages d'Anthropic.
//
//   ordre      le préfixe reste immuable : outils et prompt de l'agent, puis
//              l'historique en ajout seul. Le contexte du run (<run_context>)
//              est écrit dans le message qui ouvre le run (chat.ts), et le
//              contexte de travail épinglé (<working_context>) est ajouté en
//              DERNIER : aucun des deux ne casse le cache de l'historique.
//   purge      par lots : passé un seuil, les vieux résultats d'outils (hors
//              des 6 derniers) sont remplacés par un renvoi vers leur copie
//              complète (read_tool_output). Rarement et beaucoup à la fois :
//              chaque purge casse le cache une fois, et une purge faite le
//              reste (même texte aux requêtes suivantes).
//   budget     le poids estimé de chaque bloc (système, outils, historique,
//              résultats d'outils), pour la timeline et la jauge.

import { toolResultText, type AnthropicBlock, type AnthropicMessage, type AnthropicRequest } from "./anthropic-openai.ts";

/** Le poids d'un texte en tokens, à la louche (4 caractères par token). */
export const approxTokens = (chars: number) => Math.ceil(chars / 4);

const blocks = (m: AnthropicMessage): AnthropicBlock[] =>
  typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];

// ── Le bloc volatil ──────────────────────────────────────────────────────────

/**
 * Ajoute un bloc volatil (contexte de travail, alerte) à la fin du dernier
 * message utilisateur, marqué pour l'analyse du cache. Une copie : la requête
 * d'origine n'est pas touchée.
 */
export function appendVolatile(messages: AnthropicMessage[], text: string, mark: string): AnthropicMessage[] {
  if (!text.trim() || !messages.length) return messages;
  const block = { type: "text", text: `${mark}\n${text.trim()}` };
  const last = messages[messages.length - 1];
  if (last.role !== "user") return [...messages, { role: "user", content: [block] }];
  return [...messages.slice(0, -1), { ...last, content: [...blocks(last), block] }];
}

// ── Le budget par bloc ───────────────────────────────────────────────────────

export interface ContextUsage {
  system: number;
  tools: number;
  history: number;
  toolResults: number;
  total: number;
}

export function measureContext(req: Pick<AnthropicRequest, "system" | "tools" | "messages">): ContextUsage {
  const sys = typeof req.system === "string" ? req.system.length
    : (req.system ?? []).reduce((n, b) => n + String(b?.text ?? "").length, 0);
  const tools = approxTokens(JSON.stringify(req.tools ?? []).length);
  let history = 0;
  let results = 0;
  for (const m of req.messages ?? []) {
    for (const b of blocks(m)) {
      if (b?.type === "tool_result") results += toolResultText(b.content).length;
      else history += JSON.stringify(b ?? "").length;
    }
  }
  const out = { system: approxTokens(sys), tools, history: approxTokens(history), toolResults: approxTokens(results), total: 0 };
  out.total = out.system + out.tools + out.history + out.toolResults;
  return out;
}

// ── La purge par lots ────────────────────────────────────────────────────────

export interface PurgeSettings {
  /** La fenêtre du modèle, en tokens. */
  window: number;
  /** Le seuil : la moitié de la fenêtre, ou 60 000 tokens, le plus petit des deux. */
  trigger?: number;
  /** Les derniers résultats toujours gardés. */
  keep?: number;
  /** Le gain minimal d'une purge, en tokens : en dessous, on ne casse pas le cache pour si peu. */
  minGain?: number;
  /** Un résultat plus court reste (il coûte moins que son renvoi). */
  minChars?: number;
}

/** Ce qui a été purgé dans une session : identique d'une requête à l'autre. */
export interface PurgeState {
  /** Identifiant d'appel → texte de remplacement. */
  purged: Map<string, string>;
  batches: number;
}

export const newPurgeState = (): PurgeState => ({ purged: new Map(), batches: 0 });

export const purgeStub = (name: string, size: number, ref: string) =>
  `[Résultat de ${name} retiré du contexte pour faire de la place (${size} caractères). Si tu en as encore besoin, relis-le avec read_tool_output(ref="${ref}"), en entier ou par morceaux (offset, limit, query).]`;

/** Le nom d'outil court (sans le préfixe MCP du SDK). */
export function bareToolName(name: string): string {
  if (!name.startsWith("mcp__")) return name;
  const at = name.indexOf("__", 5);
  return at > 0 ? name.slice(at + 2) : name;
}

/** Remplace les résultats déjà purgés (même texte qu'avant : le cache tient). */
function applyPurged(messages: AnthropicMessage[], state: PurgeState): AnthropicMessage[] {
  if (!state.purged.size) return messages;
  return messages.map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = m.content.map((b) => {
      if (b?.type !== "tool_result") return b;
      const stub = state.purged.get(String(b.tool_use_id));
      if (stub === undefined) return b;
      changed = true;
      return { ...b, content: stub };
    });
    return changed ? { ...m, content } : m;
  });
}

/**
 * La purge d'une requête. `save` garde la copie complète d'un résultat et rend
 * sa référence. Rend les messages (purgés au besoin) et ce que la purge a fait.
 */
export async function purgeOldResults(
  messages: AnthropicMessage[],
  state: PurgeState,
  settings: PurgeSettings,
  estimate: number,
  save: (callId: string, name: string, text: string) => Promise<string | null>,
): Promise<{ messages: AnthropicMessage[]; purgedNow: number; gain: number }> {
  let out = applyPurged(messages, state);
  const trigger = settings.trigger ?? Math.min(60_000, Math.floor(settings.window * 0.5));
  if (estimate < trigger) return { messages: out, purgedNow: 0, gain: 0 };
  const keep = settings.keep ?? 6;
  const minChars = settings.minChars ?? 1500;
  // Le nom de chaque appel, depuis les tool_use des réponses.
  const names = new Map<string, string>();
  for (const m of out) {
    if (m.role === "assistant") for (const b of blocks(m)) if (b?.type === "tool_use") names.set(String(b.id), bareToolName(String(b.name)));
  }
  const results: Array<{ id: string; name: string; text: string }> = [];
  for (const m of out) {
    if (m.role !== "user") continue;
    for (const b of blocks(m)) {
      if (b?.type !== "tool_result") continue;
      const id = String(b.tool_use_id ?? "");
      results.push({ id, name: names.get(id) ?? "outil", text: toolResultText(b.content) });
    }
  }
  const candidates = results.slice(0, Math.max(0, results.length - keep))
    .filter((r) => r.id && !state.purged.has(r.id) && r.text.length >= minChars);
  const gain = approxTokens(candidates.reduce((n, r) => n + r.text.length, 0));
  if (!candidates.length || gain < (settings.minGain ?? 10_000)) return { messages: out, purgedNow: 0, gain: 0 };
  let purgedNow = 0;
  for (const c of candidates) {
    const ref = await save(c.id, c.name, c.text).catch(() => null);
    // Sans copie, on ne retire rien : un résultat perdu ne se relit pas.
    if (!ref) continue;
    state.purged.set(c.id, purgeStub(c.name, c.text.length, ref));
    purgedNow++;
  }
  if (purgedNow) {
    state.batches++;
    out = applyPurged(messages, state);
  }
  return { messages: out, purgedNow, gain };
}

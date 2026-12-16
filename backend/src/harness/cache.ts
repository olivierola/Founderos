// Le cache de préfixe du fournisseur (docs/harness-opencode/06, repris sur le
// Claude Agent SDK : la passerelle llm-gateway.ts s'en sert).
//
// Un fournisseur ne relit depuis son cache que la partie IDENTIQUE au début de
// la requête précédente : outils, système, puis messages, dans cet ordre. Tout
// ce qui change avant l'historique (une heure, un bloc de travail, un outil de
// plus) fait repayer l'historique entier à chaque étape. Ce module donne :
//
//   - le prix d'un modèle, cache compris (la passerelle compte le coût de
//     chaque requête, que le fournisseur le donne ou non) ;
//   - la clé de cache d'un agent (prompt_cache_key) : partagée entre ses runs
//     tant que son prompt et ses outils ne changent pas ;
//   - l'analyse de chaque requête réellement envoyée : la part du préfixe
//     précédent retrouvée à l'identique, et l'endroit où il a cassé.

import { createHash } from "node:crypto";
import { modelPriceUsdPerM } from "../edge/_shared/llm-pricing.ts";

/** Durée de vie du cache demandée pour Claude ; LLM_PROMPT_CACHE_TTL=5m revient au défaut. */
export const claudeCacheTtl = (): string => (process.env.LLM_PROMPT_CACHE_TTL ?? "1h").trim() || "1h";

export const isClaude = (model: string) => /claude|anthropic/i.test(model);

/** Le coût d'une requête en dollars : le prix du modèle, cache compris. */
export function requestCostUsd(
  model: string,
  u: { input: number; output: number; cached: number; cacheWrite: number },
  opts: { custom?: boolean } = {},
): number {
  const p = modelPriceUsdPerM(model, { custom: opts.custom, cacheTtl: isClaude(model) ? claudeCacheTtl() : undefined });
  const fresh = Math.max(0, u.input - u.cached - u.cacheWrite);
  return (fresh * p.input + u.cached * p.cacheRead + u.cacheWrite * p.cacheWrite + u.output * p.output) / 1_000_000;
}
/** Les modèles de raisonnement qui acceptent reasoning_effort (famille GPT-5, o-series). */
export const isReasoningModel = (model: string) => /(^|[/@:-])(gpt-?5|o[134])(\b|[-.@])/i.test(model) || /deepseek-reasoner/i.test(model);

/** Un hôte qui sert l'API d'OpenAI (Azure compris) : il accepte prompt_cache_key. */
export function acceptsCacheKey(baseURL: string, model: string): boolean {
  let host = "";
  try { host = new URL(baseURL).host.toLowerCase(); } catch { host = ""; }
  if (/openrouter\.ai$/.test(host)) return false;
  if (/(\.openai\.azure\.com|\.services\.ai\.azure\.com|\.models\.ai\.azure\.com|cognitiveservices\.azure\.com|api\.openai\.com)$/.test(host)) return true;
  return /^(gpt-|o[134]\b)/i.test(model);
}

const sha = (s: string, n = 12) => createHash("sha256").update(s).digest("hex").slice(0, n);

/**
 * La clé de cache d'un agent : son identifiant et l'empreinte de son préfixe
 * stable (prompt système et outils). Deux runs du même agent, même
 * configuration, tombent sur le même cache ; un prompt modifié change de clé.
 * Au plus 64 caractères (limite d'OpenAI).
 */
export function agentCacheKey(agentId: string, stablePrefix: string): string {
  return `fos-${sha(agentId, 10)}-${sha(stablePrefix, 12)}`;
}

// ── L'analyse des requêtes envoyées ──────────────────────────────────────────

/** Ce que porte un bloc volatil (contexte de travail ajouté en fin de requête) : exclu de l'analyse. */
export const VOLATILE_MARK = "<!--fos:volatile-->";

/** Un morceau du préfixe : son nom (outils, système, message n) et son empreinte. */
export interface PrefixUnit {
  label: string;
  hash: string;
  size: number;
}

/** Les champs qui ne font pas partie du contenu (marqueurs de cache déplacés d'un appel à l'autre). */
function stripMarkers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripMarkers);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "cache_control" || k === "cacheControl" || k === "providerOptions") continue;
      out[k] = stripMarkers(v);
    }
    return out;
  }
  return value;
}

const unit = (label: string, value: unknown): PrefixUnit => {
  const text = JSON.stringify(stripMarkers(value)) ?? "";
  return { label, hash: sha(text, 16), size: text.length };
};

const isVolatile = (m: unknown) => JSON.stringify(m ?? "").includes(VOLATILE_MARK);

/**
 * Le corps d'une requête (chat completions, Responses ou Anthropic) en
 * morceaux, dans l'ordre où le fournisseur les met en cache. Les blocs
 * volatils en fin de requête ne comptent pas.
 */
export function prefixUnits(body: Record<string, any>): PrefixUnit[] {
  const units: PrefixUnit[] = [];
  if (Array.isArray(body.tools) && body.tools.length) units.push(unit("outils", body.tools));
  if (body.system !== undefined) units.push(unit("système", body.system));
  if (typeof body.instructions === "string") units.push(unit("système", body.instructions));
  const list: unknown[] = Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : [];
  let end = list.length;
  while (end > 0 && isVolatile(list[end - 1])) end--;
  for (let i = 0; i < end; i++) {
    const m = list[i] as { role?: string; type?: string } | null;
    const role = m?.role ?? m?.type ?? "?";
    units.push(unit(role === "system" || role === "developer" ? "système" : `message ${i + 1} (${role})`, list[i]));
  }
  return units;
}

export interface PrefixAnalysis {
  /** Part du préfixe précédent retrouvée à l'identique (0 à 1) ; null au premier appel. */
  reuse: number | null;
  /** Le premier morceau qui a changé, quand le préfixe précédent n'est pas entièrement repris. */
  brokenAt: string | null;
  units: PrefixUnit[];
}

/** Compare une requête à la précédente de la même session. */
export function analyzePrefix(previous: PrefixUnit[] | null, body: Record<string, any>): PrefixAnalysis {
  const units = prefixUnits(body);
  if (!previous || !previous.length) return { reuse: null, brokenAt: null, units };
  let kept = 0;
  let i = 0;
  for (; i < previous.length && i < units.length; i++) {
    if (previous[i].hash !== units[i].hash) break;
    kept += previous[i].size;
  }
  const total = previous.reduce((n, u) => n + u.size, 0) || 1;
  const brokenAt = i < previous.length ? (units[i]?.label ?? previous[i].label) : null;
  return { reuse: kept / total, brokenAt, units };
}

/** Les mesures de cache d'une session : préfixe réutilisable et casses. */
export interface CacheStats {
  requests: number;
  /** Somme des parts réutilisées (moyenne = reuseSum / compared). */
  reuseSum: number;
  compared: number;
  breaks: number;
  lastBreak: string | null;
}

export const newCacheStats = (): CacheStats => ({ requests: 0, reuseSum: 0, compared: 0, breaks: 0, lastBreak: null });

/**
 * Le suivi par session : chaque requête est comparée à la précédente. Une
 * casse (le préfixe précédent n'est pas repris en entier, et moins de 90 % en
 * est réutilisable) est rendue à l'appelant, qui la trace sur le run.
 */
export function createPrefixTracker(limit = 256) {
  const last = new Map<string, PrefixUnit[]>();
  const stats = new Map<string, CacheStats>();
  return {
    observe(sessionId: string, body: Record<string, any>): PrefixAnalysis & { broken: boolean } {
      const a = analyzePrefix(last.get(sessionId) ?? null, body);
      last.set(sessionId, a.units);
      while (last.size > limit) last.delete(last.keys().next().value as string);
      const s = stats.get(sessionId) ?? newCacheStats();
      s.requests++;
      const broken = a.reuse !== null && a.brokenAt !== null && a.reuse < 0.9;
      if (a.reuse !== null) { s.compared++; s.reuseSum += a.reuse; }
      if (broken) { s.breaks++; s.lastBreak = a.brokenAt; }
      stats.set(sessionId, s);
      while (stats.size > limit) stats.delete(stats.keys().next().value as string);
      return { ...a, broken };
    },
    stats: (sessionId: string): CacheStats | null => stats.get(sessionId) ?? null,
    forget(sessionId: string) { last.delete(sessionId); stats.delete(sessionId); },
  };
}

export type PrefixTracker = ReturnType<typeof createPrefixTracker>;

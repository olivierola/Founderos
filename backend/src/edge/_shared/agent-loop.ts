
// Agent loop engine — "loop engineering" for the internal-agent runtime.
//
// The runtime already runs a durable tick loop (plan → act with tools → persist
// → re-enqueue). What this module adds is the part that makes a loop a CONTROL
// SYSTEM rather than a retry pile:
//
//   1. A SUCCESS CONTRACT (deriveContract) — the goal turned into a list of
//      TYPED checks. Deterministic ones first (a deliverable exists, a URL
//      answers, the checklist is closed, a file is on disk); the LLM judge is
//      the last resort for genuinely qualitative criteria. This is what stops a
//      loop from grading its own homework.
//   2. A VERIFY step (evaluateContract) that returns concrete, machine-checked
//      GAPS — usable as feedback to re-enter the loop — instead of a vibe.
//   3. A PROGRESS FINGERPRINT (fingerprintProgress / hasAdvanced) so the
//      controller can see stagnation: an agent burning rounds with varied
//      arguments and producing nothing. The old identical-signature guard only
//      caught literal repetition.
//   4. ONE CONTROLLER (decideNext) that reads every signal and returns a single
//      typed decision — continue / replan / finalize / abort — with the
//      interventions to inject. The tick handler applies it; it no longer
//      decides anything on its own.
//   5. A TRACE (loopEventPayload) written as a `loop` run event: what the
//      controller saw, what it decided, why. Auditable in the live timeline.
//
// Everything here is best-effort by design: a contract that cannot be derived,
// or a check that cannot be evaluated, must never block a run — it degrades to
// the previous behaviour (LLM judge, or no verification at all).

import type { SupabaseClient } from "@supabase/supabase-js";
import { callAi, safeParseJson, type ChatMessage } from "./ai.ts";
import { cheapModel, cheapProvider } from "./model-router.ts";
import { judge, noul, readNoul, qid } from "./typesafe.ts";

// ---------------------------------------------------------------------------
// Success contract
// ---------------------------------------------------------------------------

/** Check kinds, ordered from cheapest/most trustworthy to most subjective. */
export type CheckKind =
  /** A deliverable of this kind / whose name matches exists and is non-empty. */
  | "deliverable_exists"
  /** At least N deliverables were produced by this run. */
  | "deliverables_min"
  /** Every leaf of the run checklist is done (blocked items count as failures). */
  | "todos_all_done"
  /** A URL answers with a non-error status (private/local hosts are skipped). */
  | "http_ok"
  /** A file exists in the execution world (needs a shell probe; skipped without). */
  | "file_exists"
  /** A shell command exits 0 in the execution world (skipped without a probe). */
  | "command_exits_zero"
  /** The final report mentions a required element (URL, id, table, figure…). */
  | "text_contains"
  /** Qualitative criterion — evaluated by an LLM reviewer, as a last resort. */
  | "judge";

export interface SuccessCheck {
  id: string;
  kind: CheckKind;
  /** Human-readable, shown in the timeline. */
  label: string;
  args?: Record<string, unknown>;
  /** A required check that fails sends the run back into the loop. Soft checks
   *  are reported and traced but never block finalization. */
  required?: boolean;
}

export interface SuccessContract {
  goal: string;
  source: "mission" | "chat";
  checks: SuccessCheck[];
  derived_at: string;
}

export interface CheckResult {
  id: string;
  label: string;
  kind: CheckKind;
  /** true = satisfied (or skipped — a check we cannot evaluate never fails). */
  pass: boolean;
  /** Not evaluable in this environment (no probe, private host…). */
  skipped?: boolean;
  required: boolean;
  detail: string;
  /** Machine-checked (free, cannot hallucinate) vs LLM-judged. */
  deterministic: boolean;
}

export interface ContractVerdict {
  pass: boolean;
  results: CheckResult[];
  /** Concrete gaps to feed back into the loop (required failures only). */
  gaps: string[];
  /** Non-blocking failures — reported, and included as hints on a re-entry. */
  soft: string[];
}

const CHECK_KINDS: CheckKind[] = [
  "deliverable_exists", "deliverables_min", "todos_all_done", "http_ok",
  "file_exists", "command_exits_zero", "text_contains", "judge",
];

/** Derive the run's success contract. Deterministic seeds come from structured
 *  data we already hold (expected deliverables, the checklist); one cheap LLM
 *  call turns the free-text criteria (`done_when`, acceptance criteria, or the
 *  user's own request in chat) into additional typed checks. Returns null when
 *  there is genuinely nothing to check — the caller then behaves as before. */
export async function deriveContract(opts: {
  source: "mission" | "chat";
  goal: string;
  doneWhen?: string | null;
  acceptanceCriteria?: string | null;
  expectedDeliverables?: Array<{ kind: string; name: string; description?: string }>;
  hasTodos?: boolean;
}): Promise<SuccessContract | null> {
  const checks: SuccessCheck[] = [];
  let n = 0;
  const nextId = () => `c${++n}`;

  // ── Deterministic seeds ────────────────────────────────────────────────────
  for (const d of (opts.expectedDeliverables ?? []).slice(0, 6)) {
    if (!d?.name) continue;
    checks.push({
      id: nextId(),
      kind: "deliverable_exists",
      label: `Livrable « ${d.name} » produit${d.kind ? ` (${d.kind})` : ""}`,
      args: { kind: d.kind || undefined, name_contains: firstMeaningfulWord(d.name) },
      required: true,
    });
  }
  if (opts.hasTodos) {
    // Soft: a legitimately blocked step should not deadlock the run — it is
    // surfaced as a gap, and the controller decides.
    checks.push({ id: nextId(), kind: "todos_all_done", label: "Toutes les étapes de la checklist sont closes", required: false });
  }

  // ── LLM extraction of the free-text criteria into typed checks ─────────────
  const criteria = [
    opts.doneWhen ? `DONE WHEN: ${opts.doneWhen}` : "",
    opts.acceptanceCriteria ? `ACCEPTANCE CRITERIA:\n${opts.acceptanceCriteria}` : "",
  ].filter(Boolean).join("\n\n");
  if (criteria || opts.source === "chat") {
    try {
      const res = await callAi({
        task: "json_extraction",
        provider: cheapProvider(), model: cheapModel(),
        jsonMode: true,
        maxTokens: 800,
        temperature: 0.1,
        systemPrompt: [
          "You turn a task's definition of done into MACHINE-CHECKABLE checks for an autonomous agent's control loop.",
          "Return STRICT JSON: {\"checks\":[{\"kind\":\"...\",\"label\":\"...\",\"args\":{...},\"required\":true|false}]}",
          "Allowed kinds and their args:",
          '- "deliverable_exists" {"kind"?:"report|markdown|csv|json|...","name_contains"?:"word"} — an artifact must be saved.',
          '- "deliverables_min" {"count":N} — at least N artifacts.',
          '- "http_ok" {"url":"https://…"} — a URL must answer. ONLY if an explicit URL appears in the task.',
          '- "file_exists" {"path":"/abs/or/rel/path"} — ONLY if an explicit path appears in the task.',
          '- "command_exits_zero" {"command":"npm test"} — ONLY if an explicit command/test suite appears in the task.',
          '- "text_contains" {"needle":"…"} — the final report must mention this exact element (an id, a URL, a table name).',
          '- "judge" {"criterion":"…"} — qualitative only, when nothing above can express it.',
          "RULES: 3 checks max. NEVER invent a URL, a path or a command that is not written in the task — when in doubt use judge. Prefer deterministic kinds over judge. Labels in French, short, verifiable.",
        ].join("\n"),
        userPrompt: [
          `# Objectif\n${opts.goal.slice(0, 1200)}`,
          criteria ? `\n# Critères\n${criteria.slice(0, 1500)}` : "",
        ].join("\n"),
      });
      const parsed = safeParseJson<{ checks?: Array<{ kind?: string; label?: string; args?: Record<string, unknown>; required?: boolean }> }>(res.content);
      for (const c of (parsed?.checks ?? []).slice(0, 3)) {
        const kind = String(c?.kind ?? "") as CheckKind;
        if (!CHECK_KINDS.includes(kind)) continue;
        const label = String(c?.label ?? "").slice(0, 160);
        if (!label) continue;
        // Guard the model's favourite hallucination: a check whose target was
        // never mentioned. If the argument's value does not appear in the task
        // text, downgrade it to a judge criterion instead of failing the run on
        // an invented URL/path/command.
        const args = (c?.args ?? {}) as Record<string, unknown>;
        const haystack = `${opts.goal}\n${criteria}`.toLowerCase();
        const target = String(args.url ?? args.path ?? args.command ?? "").toLowerCase();
        // In CHAT, a qualitative criterion never blocks: the "goal" is a single
        // user message, so a judge check derived from it is the most likely to
        // be over-strict — it is reported, not enforced. Missions, which have a
        // real brief and acceptance criteria, keep theirs binding.
        const required = c?.required !== false && !(opts.source === "chat" && kind === "judge");
        if (target && !haystack.includes(target.slice(0, Math.min(target.length, 24)))) {
          checks.push({ id: nextId(), kind: "judge", label, args: { criterion: label }, required: opts.source !== "chat" && c?.required !== false });
          continue;
        }
        checks.push({ id: nextId(), kind, label, args, required });
      }
    } catch { /* extraction is best-effort — the deterministic seeds still stand */ }
  }

  if (checks.length === 0) return null;
  return { goal: opts.goal.slice(0, 600), source: opts.source, checks, derived_at: new Date().toISOString() };
}

function firstMeaningfulWord(s: string): string {
  const w = s.toLowerCase().replace(/[^a-z0-9àâçéèêëîïôûùüÿñ\s-]/gi, " ").split(/\s+/)
    .find((x) => x.length >= 4 && !["rapport", "report", "fichier", "document"].includes(x));
  return (w ?? s.slice(0, 12)).slice(0, 24);
}

// ---------------------------------------------------------------------------
// Contract evaluation
// ---------------------------------------------------------------------------

/** Probe into the agent's execution world (runner/sandbox shell), when one is
 *  available. Returning null means "cannot evaluate" → the check is skipped. */
export type LoopProbe = (
  kind: "file_exists" | "command_exits_zero",
  args: Record<string, unknown>,
) => Promise<{ pass: boolean; detail: string } | null>;

export async function evaluateContract(opts: {
  admin: SupabaseClient;
  runId: string;
  contract: SuccessContract;
  finalOutput: string;
  probe?: LoopProbe;
  /** L'espace de travail, pour le jugement rapide. Absent = on garde le
   *  reviewer génératif, comme avant. */
  workspaceId?: string | null;
  projectId?: string | null;
}): Promise<ContractVerdict> {
  const { admin, runId, contract, finalOutput } = opts;
  const results: CheckResult[] = [];

  // One fetch each, shared by every check that needs them.
  const [{ data: delivs }, { data: runRow }] = await Promise.all([
    admin.from("internal_agent_deliverables").select("kind, name, content, file_url").eq("run_id", runId).limit(30),
    admin.from("internal_agent_runs").select("todos").eq("id", runId).maybeSingle(),
  ]);
  const deliverables = (delivs ?? []) as Array<{ kind: string; name: string; content: string | null; file_url: string | null }>;
  const nonEmpty = deliverables.filter((d) => (d.content && String(d.content).trim().length > 20) || d.file_url);
  const todos = Array.isArray((runRow as { todos?: unknown } | null)?.todos)
    ? ((runRow as { todos: Array<{ id: string; status: string; title: string; parent_id?: string }> }).todos)
    : [];

  const judgeQueue: SuccessCheck[] = [];

  for (const c of contract.checks) {
    const required = c.required !== false;
    const base = { id: c.id, label: c.label, kind: c.kind, required };
    const args = c.args ?? {};
    switch (c.kind) {
      case "deliverable_exists": {
        const wantKind = typeof args.kind === "string" ? args.kind.toLowerCase() : null;
        const wantName = typeof args.name_contains === "string" ? args.name_contains.toLowerCase() : null;
        const hit = nonEmpty.find((d) =>
          (!wantKind || String(d.kind).toLowerCase() === wantKind) &&
          (!wantName || String(d.name).toLowerCase().includes(wantName)));
        // A kind mismatch alone is not worth failing on (the agent may have
        // picked "markdown" where the brief said "report") — accept any
        // non-empty deliverable whose NAME matches.
        const byName = !hit && wantName ? nonEmpty.find((d) => String(d.name).toLowerCase().includes(wantName)) : null;
        // …and neither is a NAME mismatch. The expected name is a guess the
        // planner made before the work existed ("Rapport d'analyse"); the agent
        // titles its report from what it found ("Marchés bouleversés par l'IA").
        // Failing on that marked correct runs red and told the human "aucun
        // livrable enregistré" while the report sat right there. The name is a
        // bonus; the deliverable existing is the check.
        const anyOfKind = !hit && !byName
          ? nonEmpty.find((d) => !wantKind || String(d.kind).toLowerCase() === wantKind) ?? nonEmpty[0]
          : null;
        const found = hit ?? byName ?? anyOfKind;

        // A report must be the JSON DOCUMENT, not prose in a JSON wrapper.
        // Only the structure is required: a report made of plain sections is
        // legitimate — charts and KPIs are the right answer when there are
        // numbers to show, not a quota to fill. What is rejected is content
        // that never was the report shape at all.
        // A report or a deck must be the Editor.js DOCUMENT, not prose in a
        // JSON wrapper. This checked  — the field of the format that
        // preceded blocks — so every correctly published report failed the
        // contract the day the contract stopped matching reality.
        const kindLower = String(found?.kind ?? "").toLowerCase();
        if (found && (kindLower === "report" || kindLower === "presentation")) {
          let blocks = 0;
          try {
            const doc = JSON.parse(String(found.content ?? "{}"));
            blocks = Array.isArray(doc?.blocks) ? doc.blocks.length : 0;
          } catch { blocks = 0; }
          if (blocks === 0) {
            results.push({
              ...base, deterministic: true, pass: false,
              detail: `« ${found.name} » ne contient aucun bloc : son contenu n'est pas le document attendu ({ blocks: [...] }). Reconstruis-le avec add_block puis publish_artifact.`,
            });
            break;
          }
        }

        results.push({
          ...base, deterministic: true,
          pass: Boolean(found),
          detail: found
            ? (hit || byName ? `trouvé : ${found.name}` : `trouvé : ${found.name} (nom différent de « ${wantName ?? "?"} » attendu)`)
            : "aucun livrable enregistré pour ce run",
        });
        break;
      }
      case "deliverables_min": {
        const want = Math.max(1, Number(args.count) || 1);
        results.push({ ...base, deterministic: true, pass: nonEmpty.length >= want, detail: `${nonEmpty.length}/${want} livrable(s) non vides` });
        break;
      }
      case "todos_all_done": {
        const parentIds = new Set(todos.filter((t) => t.parent_id).map((t) => t.parent_id));
        const leaves = todos.filter((t) => !parentIds.has(t.id));
        const open = leaves.filter((t) => t.status !== "done");
        results.push({
          ...base, deterministic: true,
          pass: leaves.length > 0 && open.length === 0,
          detail: leaves.length === 0 ? "pas de checklist" : open.length === 0 ? `${leaves.length}/${leaves.length} étapes closes` : `restant : ${open.map((t) => `${t.title}${t.status === "blocked" ? " (bloqué)" : ""}`).slice(0, 4).join(", ")}`,
        });
        break;
      }
      case "http_ok": {
        const url = String(args.url ?? "");
        const r = await probeUrl(url);
        results.push({ ...base, deterministic: true, pass: r.pass, skipped: r.skipped, detail: r.detail });
        break;
      }
      case "file_exists":
      case "command_exits_zero": {
        const r = opts.probe ? await opts.probe(c.kind, args).catch(() => null) : null;
        if (!r) results.push({ ...base, deterministic: true, pass: true, skipped: true, detail: "non vérifiable (pas d'exécuteur disponible)" });
        else results.push({ ...base, deterministic: true, pass: r.pass, detail: r.detail });
        break;
      }
      case "text_contains": {
        // Keyword match, not literal-phrase match. The planner writes needles
        // like "secteurs où l'impact est déjà mesurable"; no report ever
        // contains that exact string, so the check failed on every correct run.
        // What it is really asking is whether the subject is covered.
        const needle = String(args.needle ?? "").toLowerCase().trim();
        const hay = `${finalOutput}\n${deliverables.map((d) => d.content ?? "").join("\n")}`.toLowerCase();
        if (!needle) { results.push({ ...base, deterministic: true, pass: true, detail: "rien à chercher" }); break; }
        const words = needle
          .normalize("NFD").replace(/[̀-ͯ]/g, "")
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length > 3 && !/^(dans|pour|avec|est|sont|leur|plus|tout|deja|ou)$/.test(w));
        const flat = hay.normalize("NFD").replace(/[̀-ͯ]/g, "");
        const hits = words.filter((w) => flat.includes(w));
        // Literal hit, or two thirds of the significant words present.
        const pass = hay.includes(needle) || (words.length > 0 && hits.length >= Math.ceil(words.length * 0.66));
        results.push({
          ...base, deterministic: true, pass,
          detail: pass
            ? `« ${needle} » couvert (${hits.length}/${words.length} termes)`
            : `sujet « ${needle} » peu couvert (${hits.length}/${words.length} termes présents)`,
        });
        break;
      }
      case "judge":
        judgeQueue.push(c);
        break;
    }
  }

  // ── Le verdict sur les critères « à juger » ───────────────────────────────
  //
  // Deux chemins pour la même question. Le RAPIDE (Jev) pose un `noul` par
  // critère dans un seul appel typé : « ce critère est-il réellement rempli ? »
  // — une seconde, une fraction de centime, et une probabilité calibrée plutôt
  // qu'un "true" écrit par un modèle qui voulait faire plaisir. Le GÉNÉRATIF
  // reste le chemin par défaut et le repli : usage éteint, mode shadow, API
  // muette, il reprend la main sans que personne ne s'en aperçoive.
  if (judgeQueue.length > 0) {
    const verdicts = (opts.workspaceId
      ? await judgeChecksFast(opts, judgeQueue, contract, finalOutput, deliverables).catch(() => null)
      : null)
      ?? await judgeChecks(judgeQueue, contract, finalOutput, deliverables).catch(() => null);
    for (const c of judgeQueue) {
      const v = verdicts?.[c.id];
      results.push({
        id: c.id, label: c.label, kind: "judge", required: c.required !== false,
        deterministic: false,
        // No verdict = do not block. A judge that failed to answer must never
        // hold a finished run hostage.
        pass: v ? v.pass : true,
        skipped: !v,
        detail: v ? v.detail : "juge indisponible — critère non bloquant",
      });
    }
  }

  const gaps = results.filter((r) => r.required && !r.pass && !r.skipped).map((r) => `${r.label} → ${r.detail}`);
  const soft = results.filter((r) => !r.required && !r.pass && !r.skipped).map((r) => `${r.label} → ${r.detail}`);
  // Soft failures never block, but they ARE handed to the agent when the run is
  // already going back into the loop — free extra quality for no extra round.
  return { pass: gaps.length === 0, results, gaps, soft };
}

async function probeUrl(url: string): Promise<{ pass: boolean; detail: string; skipped?: boolean }> {
  if (!/^https?:\/\//i.test(url)) return { pass: true, skipped: true, detail: "URL non testable" };
  // A private / local host is unreachable FROM the edge even when it is up for
  // the user — never fail a run on that.
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[?::1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url)) {
    return { pass: true, skipped: true, detail: "hôte privé — non joignable depuis le backend" };
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { method: "GET", redirect: "follow", signal: ctrl.signal });
    clearTimeout(t);
    return { pass: res.status < 400, detail: `HTTP ${res.status}` };
  } catch (e) {
    return { pass: false, detail: `injoignable (${e instanceof Error ? e.message.slice(0, 80) : "erreur réseau"})` };
  }
}

/**
 * Le même verdict, en une passe typée.
 *
 * Un critère de contrat est exactement ce que TypeSafe appelle un jugement
 * atomique : « quelqu'un de compétent pourrait trancher en quelques secondes ».
 * Toute la batterie part dans UN appel, et chaque réponse est une probabilité —
 * ce qui donne un détail honnête (« p=0,42 ») là où le reviewer génératif
 * écrivait une phrase d'autant plus assurée qu'elle était fausse.
 *
 * Rend `null` dès que le jugement n'est pas applicable : le chemin d'avant
 * reprend alors la main, y compris en mode shadow où l'appel a bien eu lieu et
 * a été journalisé pour comparaison.
 */
async function judgeChecksFast(
  opts: { admin: SupabaseClient; runId: string; workspaceId?: string | null; projectId?: string | null },
  checks: SuccessCheck[],
  contract: SuccessContract,
  finalOutput: string,
  deliverables: Array<{ kind: string; name: string; content: string | null; file_url: string | null }>,
): Promise<Record<string, { pass: boolean; detail: string }> | null> {
  if (!opts.workspaceId) return null;
  const byQid = new Map<string, SuccessCheck>();
  const questions: Record<string, ReturnType<typeof noul>> = {};
  for (const c of checks.slice(0, 20)) {
    let id = qid(c.id);
    while (byQid.has(id)) id += "_";
    byQid.set(id, c);
    questions[id] = noul(
      `Critère : ${String(c.args?.criterion ?? c.label)}`,
      {
        true: "Le rapport final et les livrables montrent que le critère est réellement rempli.",
        false: "Le critère n'est pas rempli, ou n'est affirmé que par le rapport sans preuve.",
      },
    );
  }
  if (byQid.size === 0) return null;

  const verdict = await judge(
    { admin: opts.admin, workspaceId: opts.workspaceId, projectId: opts.projectId ?? null, runId: opts.runId },
    "run_end",
    {
      objectif: contract.goal,
      livrables: deliverables.map((d, i) => ({
        type: d.kind, nom: d.name,
        taille: d.content ? String(d.content).length : 0,
        fichier: d.file_url ?? null,
        // Le juge doit voir ce qu'il juge : un extrait du contenu, pas sa seule taille.
        extrait: deliverableExcerpt(d.content, i),
      })),
      rapport_final: finalOutput.slice(0, 6000),
    },
    questions,
    { subject: `contrat · ${byQid.size} critère(s)` },
  );
  if (!verdict?.apply) return null;

  const out: Record<string, { pass: boolean; detail: string }> = {};
  for (const [id, c] of byQid) {
    const p = readNoul(verdict, id);
    if (p === null) continue;
    out[c.id] = {
      pass: p >= verdict.threshold,
      detail: p >= verdict.threshold
        ? `jugé rempli (p=${p.toFixed(2)})`
        : `jugé non rempli (p=${p.toFixed(2)}) — la preuve manque dans le rapport ou les livrables`,
    };
  }
  // Une batterie qui ne rend rien d'exploitable n'est pas un verdict : on
  // laisse le reviewer génératif faire son travail plutôt que de déclarer
  // tous les critères remplis par défaut.
  return Object.keys(out).length ? out : null;
}

/**
 * L'extrait d'un livrable remis au juge : il ne voyait que le nom et la taille,
 * et devait pourtant juger sur pièces. Les premiers livrables ont plus de
 * place ; le total reste borné.
 */
export function deliverableExcerpt(content: string | null, index: number): string {
  const text = String(content ?? "").trim();
  if (!text) return "";
  const room = index < 2 ? 2500 : index < 5 ? 1000 : 0;
  if (!room) return "";
  return text.length <= room ? text : `${text.slice(0, room)}\n… (${text.length - room} caractères de plus)`;
}

async function judgeChecks(
  checks: SuccessCheck[],
  contract: SuccessContract,
  finalOutput: string,
  deliverables: Array<{ kind: string; name: string; content: string | null; file_url: string | null }>,
): Promise<Record<string, { pass: boolean; detail: string }> | null> {
  const delivList = deliverables
    .map((d, i) => {
      const head = `- [${d.kind}] ${d.name} — ${d.content ? `${String(d.content).length} caractères` : d.file_url ?? "vide"}`;
      const excerpt = deliverableExcerpt(d.content, i);
      return excerpt ? `${head}\n  Extrait :\n${excerpt.replace(/^/gm, "  > ")}` : head;
    })
    .join("\n") || "(aucun livrable)";
  const res = await callAi({
    task: "classification",
    provider: cheapProvider(), model: cheapModel(),
    jsonMode: true,
    maxTokens: 700,
    systemPrompt:
      "You are a strict QA reviewer for an autonomous agent. For EACH criterion, decide whether the agent's output genuinely satisfies it. Judge only what is evidenced by the final report and the deliverables — an unsupported claim is a FAIL. " +
      'Return STRICT JSON: {"verdicts":[{"id":"c1","pass":true|false,"detail":"short concrete reason, in French"}]}',
    userPrompt: [
      `OBJECTIF: ${contract.goal}`,
      `\nCRITÈRES:\n${checks.map((c) => `- ${c.id}: ${String(c.args?.criterion ?? c.label)}`).join("\n")}`,
      `\nLIVRABLES PRODUITS:\n${delivList}`,
      `\nRAPPORT FINAL:\n${finalOutput.slice(0, 3500)}`,
    ].join("\n"),
  });
  const parsed = safeParseJson<{ verdicts?: Array<{ id?: string; pass?: boolean; detail?: string }> }>(res.content);
  if (!parsed?.verdicts) return null;
  const out: Record<string, { pass: boolean; detail: string }> = {};
  for (const v of parsed.verdicts) {
    if (!v?.id) continue;
    out[String(v.id)] = { pass: v.pass === true, detail: String(v.detail ?? "").slice(0, 200) };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Progress fingerprint (stagnation detection)
// ---------------------------------------------------------------------------

export interface ProgressFingerprint {
  todos_done: number;
  todos_total: number;
  deliverables: number;
  /** Distinct tool signatures seen so far — grows when the agent tries new things. */
  tool_sigs: number;
  /** Total transcript size — grows even when nothing useful happens (not scored). */
  chars: number;
}

export async function fingerprintProgress(
  admin: SupabaseClient,
  runId: string,
  messages: ChatMessage[],
): Promise<ProgressFingerprint> {
  const [{ count: delivCount }, { data: runRow }] = await Promise.all([
    admin.from("internal_agent_deliverables").select("id", { count: "exact", head: true }).eq("run_id", runId),
    admin.from("internal_agent_runs").select("todos").eq("id", runId).maybeSingle(),
  ]);
  const todos = Array.isArray((runRow as { todos?: unknown } | null)?.todos)
    ? ((runRow as { todos: Array<{ id: string; status: string; parent_id?: string }> }).todos)
    : [];
  const parentIds = new Set(todos.filter((t) => t.parent_id).map((t) => t.parent_id));
  const leaves = todos.filter((t) => !parentIds.has(t.id));
  const sigs = new Set<string>();
  for (const m of messages) {
    for (const c of (m as { tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> }).tool_calls ?? []) {
      if (c.function?.name) sigs.add(`${c.function.name}:${(c.function.arguments ?? "").slice(0, 120)}`);
    }
  }
  return {
    todos_done: leaves.filter((t) => t.status === "done").length,
    todos_total: leaves.length,
    deliverables: delivCount ?? 0,
    tool_sigs: sigs.size,
    chars: JSON.stringify(messages).length,
  };
}

/** Did this tick move the run forward? Progress = a step closed, a deliverable
 *  produced, or genuinely NEW ground covered (new tool signatures). Burning
 *  rounds re-running the same things with different arguments is not progress. */
export function hasAdvanced(prev: ProgressFingerprint | null, next: ProgressFingerprint): boolean {
  if (!prev) return true;
  if (next.todos_done > prev.todos_done) return true;
  if (next.deliverables > prev.deliverables) return true;
  if (next.todos_total > prev.todos_total) return true; // decomposition is progress
  // At least two genuinely new approaches tried this tick.
  return next.tool_sigs - prev.tool_sigs >= 2;
}

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

export interface LoopSignals {
  /** The model produced a final answer this tick. */
  finished: boolean;
  roundsUsed: number;
  maxRounds: number;
  costUsd: number;
  maxCostUsd: number;
  /** Tool errors accumulated since the last re-plan. */
  errorCount: number;
  /** The identical-signature guard tripped. */
  loopDetected: boolean;
  /** Tools that failed ≥3 times in a row (circuit breaker). */
  brokenTools: string[];
  /** Consecutive ticks with no measurable progress. */
  stagnantTicks: number;
  replans: number;
  maxReplans: number;
  /** AgentPilot : ce blocage dépend d'une chose que seul l'humain peut donner
   *  (accès, document, décision). Calculé HORS du contrôleur, et seulement
   *  quand il s'apprête à replanifier — il reste donc une entrée comme les
   *  autres, et le contrôleur reste pur. */
  needsHuman?: boolean;
  /** Actions refusées par les garde-fous (bloc avant exécution) : d'affilée,
   *  et sur tout le run. Voir DENIAL_LIMITS. */
  guardrailDenials?: { consecutive: number; total: number };
  /** Le diagnostic des outils en échec répété (tool-error-diagnosis.ts) : la
   *  cause probable, l'ajustement, et, quand le modèle léger a été consulté,
   *  son explication. C'est ce qui permet d'ajuster au lieu de répéter. */
  toolDiagnoses?: ToolDiagnosisSignal[];
  /** Les causes des erreurs d'outil depuis la dernière replanification. */
  errorCauses?: Array<{ label: string; count: number }>;
}

export interface ToolDiagnosisSignal {
  tool: string;
  label: string;
  needsHuman: boolean;
  transient: boolean;
  advice: string;
  /** L'analyse des tentatives par le modèle léger (explainRepeatedFailure). */
  explanation?: { cause: string; fix: string; giveUp: boolean };
}

/** Une ligne de consigne par outil diagnostiqué. */
function diagnosisLines(ds: ToolDiagnosisSignal[]): string[] {
  return ds.map((d) => d.explanation
    ? `- ${d.tool} : ${d.explanation.cause} → À FAIRE : ${d.explanation.fix}`
    : `- ${d.tool} : cause probable « ${d.label} » → À FAIRE : ${d.advice}`);
}

/**
 * Le suivi des refus (denialTracking, superharness). Un agent à qui un
 * garde-fou refuse une action essaie souvent une variante de la même action,
 * puis une autre : chaque refus coûte un tour, et rien ne l'arrêtait — le
 * disjoncteur par outil ne voit pas ces refus, qui ne sont pas des pannes.
 * Trois d'affilée : on lui dit d'arrêter de contourner et de demander à
 * l'humain. Vingt sur le run : on finalise avec l'acquis.
 */
export const DENIAL_LIMITS = { maxConsecutive: 3, maxTotal: 20 } as const;

export type LoopAction = "continue" | "replan" | "finalize" | "abort";

export interface LoopDecision {
  action: LoopAction;
  /** Short, user-facing (French) — traced and shown in the timeline. */
  reason: string;
  /** Messages to append to the transcript before the next round. */
  interventions: Array<{ tag: string; content: string }>;
  /** Move this run to the heavy reasoning model. */
  escalateModel: boolean;
  /** Consumes one re-plan credit. */
  consumesReplan: boolean;
}

export const STAGNATION_LIMIT = 3;   // ticks without progress before re-planning
const ERROR_FLOOD = 10;              // tool errors since the last re-plan

/** The single decision point of the loop. Pure: same signals → same decision,
 *  which is what makes the loop reproducible and testable. */
export function decideNext(s: LoopSignals): LoopDecision {
  const interventions: Array<{ tag: string; content: string }> = [];

  // A tool that keeps failing gets a course-correction nudge whatever else is
  // decided — it composes with continue AND with replan. With a diagnosis, the
  // nudge says WHY it fails and WHAT to change, tool by tool, instead of a
  // generic "try something else".
  const diagnosed = (s.toolDiagnoses ?? []).filter((d) => s.brokenTools.includes(d.tool));
  if (!s.finished && s.brokenTools.length > 0) {
    interventions.push({
      tag: "circuit_breaker",
      content: diagnosed.length
        ? [
          `OUTIL(S) EN ÉCHEC RÉPÉTÉ : ${s.brokenTools.join(", ")} — ≥3 échecs d'affilée. Voici ce qui les fait échouer et l'ajustement à faire :`,
          ...diagnosisLines(diagnosed),
          `Applique l'ajustement au lieu de refaire le même appel. Si l'outil reste inutilisable, marque l'étape bloquée (update_todos status="blocked" + note) et CONTINUE le reste du plan : un résultat partiel utile vaut mieux que rien.`,
        ].join("\n")
        : `OUTIL(S) EN ÉCHEC RÉPÉTÉ : ${s.brokenTools.join(", ")} — a/ont échoué ≥3 fois d'affilée. N'insiste PAS de la même manière. Choisis : (a) une approche VRAIMENT différente (autre outil, autre source/paramètres), OU (b) marque l'étape concernée comme bloquée (update_todos status="blocked" + note) et CONTINUE le reste du plan. Ne bloque jamais tout le run sur un seul outil cassé — livre un résultat partiel utile plutôt que rien.`,
    });
  }
  // Every broken tool is blocked by something only the human can give (an
  // access, a connection, a credit): no re-plan will produce it. Ask now —
  // deterministic, from the diagnosis, without waiting for a stagnation.
  const humanBlocked = !s.finished && s.brokenTools.length > 0 &&
    s.brokenTools.every((t) => diagnosed.some((d) => d.tool === t && (d.needsHuman || d.explanation?.giveUp)));
  // Same composition rule for guardrail refusals: a nudge, whatever else is
  // decided — but one that points at the human, not at another approach.
  const denials = s.guardrailDenials;
  if (!s.finished && denials && denials.consecutive >= DENIAL_LIMITS.maxConsecutive) {
    interventions.push({
      tag: "guardrail_denials",
      content: `REFUS EN SÉRIE : les garde-fous de cet espace ont bloqué tes ${denials.consecutive} dernières actions. Ne cherche PAS à contourner un garde-fou avec une variante de la même action (autre outil, autres paramètres, découpage) : c'est précisément ce qu'il interdit. Deux options seulement : (a) termine le travail SANS cette action, en livrant ce qui est possible ; (b) si elle est indispensable, appelle ask_user en expliquant ce qui est bloqué, par quel garde-fou, et pourquoi tu en as besoin — l'humain décide.`,
    });
  }

  // 1. Hard runaway: past every budget with no end in sight → stop cleanly.
  if (!s.finished && (s.roundsUsed >= s.maxRounds * 1.5 || (s.maxCostUsd > 0 && s.costUsd >= s.maxCostUsd * 2))) {
    return {
      action: "abort", escalateModel: false, consumesReplan: false, interventions,
      reason: `Budget très largement dépassé (${s.roundsUsed} rounds, $${s.costUsd.toFixed(3)}) — arrêt de la boucle.`,
    };
  }

  // 2. The model says it's done → go verify against the contract.
  if (s.finished) {
    return { action: "finalize", escalateModel: false, consumesReplan: false, interventions, reason: "L'agent a produit une réponse finale — vérification du contrat." };
  }

  // 3. Budget reached → wrap up with what exists (never end empty-handed).
  const overCost = s.maxCostUsd > 0 && s.costUsd >= s.maxCostUsd;
  if (s.roundsUsed >= s.maxRounds || overCost) {
    return {
      action: "finalize", escalateModel: false, consumesReplan: false, interventions,
      reason: overCost
        ? `Budget de coût atteint ($${s.costUsd.toFixed(3)} / $${s.maxCostUsd}) — finalisation avec l'acquis.`
        : `Budget d'étapes atteint (${s.roundsUsed}/${s.maxRounds}) — finalisation avec l'acquis.`,
    };
  }

  // 3b. The guardrails have refused too much of what this run tries to do: it
  // cannot make progress within the rules. Ship what exists, say why.
  if (denials && denials.total >= DENIAL_LIMITS.maxTotal) {
    return {
      action: "finalize", escalateModel: false, consumesReplan: false, interventions,
      reason: `${denials.total} actions refusées par les garde-fous sur ce run — finalisation avec l'acquis plutôt que de nouvelles tentatives.`,
    };
  }

  // 4. Stuck: looping, drowning in errors, or producing nothing for N ticks —
  // or blocked on a tool only the human can unblock (diagnosis above).
  const stagnating = s.stagnantTicks >= STAGNATION_LIMIT;
  if ((s.loopDetected || s.errorCount >= ERROR_FLOOD || stagnating || humanBlocked) && s.replans < s.maxReplans) {
    // Ce qui manque est hors de portée de l'agent : une replanification de plus
    // ne ferait que brûler des tours. On lui fait poser la question — il la
    // formule, ask_user met le run en pause. Pas d'escalade de modèle : le
    // raisonneur ne fabrique pas un accès manquant. Consomme un crédit de
    // replanification, pour qu'une escalade ne puisse pas se répéter à l'infini.
    if (s.needsHuman || humanBlocked) {
      interventions.push({
        tag: "escalate_human",
        content: "STOP — what blocks you is something only the USER can provide (an access, a missing document or data, or a decision that is theirs to make). Do not retry and do not re-plan around it. Call ask_user NOW with ONE precise question: say what you already did, what exactly is missing, and what you will do once you have it. If part of the work can be delivered without it, say so in the question.",
      });
      return {
        action: "replan", escalateModel: false, consumesReplan: true, interventions,
        reason: "Blocage qui dépend de l'utilisateur — question posée plutôt qu'une replanification.",
      };
    }
    const why = s.loopDetected
      ? "Boucle détectée (même appel répété)"
      : stagnating
      ? `Stagnation : ${s.stagnantTicks} ticks sans progrès mesurable`
      : `Trop d'erreurs accumulées (${s.errorCount})`;
    interventions.push({
      tag: "replan",
      content: s.loopDetected
        ? "STOP — you are LOOPING: you've repeated the same tool call with the same arguments several times and it is not working. Do NOT run it again. Step back and write a short REVISED plan: state why the approach fails, pick a genuinely different approach (different tool, different inputs, or split the step), then execute the new plan."
        : stagnating
        ? "STOP — you are BURNING STEPS WITHOUT PROGRESS: several rounds have produced no closed step and no deliverable. Step back and answer, in one short paragraph: what is actually blocking you, what you have already established, and what is the SHORTEST path to a usable result. Then update_todos (mark what is really done / blocked), narrow the scope if needed, and produce a concrete deliverable with what you already have — a partial but real result beats more exploration."
        : "STOP — you have accumulated many tool errors. Step back and RE-PLAN: list which steps of your plan are actually done, which failed and WHY (read the error messages), and write a short revised plan that works around the failures (different tool, different approach, or narrower scope). Then execute the revised plan. Do not repeat calls that already failed the same way." +
          (s.errorCauses?.length
            ? `\nCauses relevées par le harnais sur ces erreurs : ${s.errorCauses.map((c) => `${c.label} ×${c.count}`).join(", ")}. Traite chaque cause par son ajustement (le [DIAGNOSTIC] sous chaque erreur le donne).`
            : ""),
    });
    return {
      action: "replan", escalateModel: true, consumesReplan: true, interventions,
      reason: `${why} — replanification ${s.replans + 1}/${s.maxReplans}.`,
    };
  }

  // 5. Out of re-plan credits and still stuck → cut losses, deliver the partial.
  if ((s.loopDetected || stagnating) && s.replans >= s.maxReplans) {
    return {
      action: "finalize", escalateModel: false, consumesReplan: false, interventions,
      reason: `Toujours bloqué après ${s.replans} replanifications — finalisation avec le résultat partiel.`,
    };
  }

  return { action: "continue", escalateModel: false, consumesReplan: false, interventions, reason: "Progression normale." };
}

// ---------------------------------------------------------------------------
// Budgets & trace
// ---------------------------------------------------------------------------

/** Per-agent budgets, finally enforced. `max_steps` is authored as a number of
 *  PLAN steps (templates use 8-24), not of LLM rounds — a step costs several
 *  rounds — so it is expanded into a round budget and clamped to a sane range.
 *  The old hard-coded 400 becomes the ceiling, not the rule. */
export function resolveBudgets(agent: { max_steps?: number | null; max_run_cost_usd?: number | null }, mode: "chat" | "mission") {
  const steps = Number(agent.max_steps);
  const rounds = Number.isFinite(steps) && steps > 0 ? Math.round(steps * 15) : mode === "chat" ? 240 : 300;
  const cost = Number(agent.max_run_cost_usd);
  return {
    maxRounds: Math.min(Math.max(rounds, 60), 400),
    maxCostUsd: Number.isFinite(cost) && cost > 0 ? cost : 0, // 0 = no cost ceiling
  };
}

/** The audit record of one controller iteration. */
export function loopEventPayload(opts: {
  iteration: number;
  decision: LoopDecision;
  signals: LoopSignals;
  progress?: ProgressFingerprint;
  verdict?: ContractVerdict | null;
}): Record<string, unknown> {
  return {
    iteration: opts.iteration,
    action: opts.decision.action,
    reason: opts.decision.reason,
    escalated: opts.decision.escalateModel,
    signals: {
      rounds: `${opts.signals.roundsUsed}/${opts.signals.maxRounds}`,
      cost_usd: Number(opts.signals.costUsd.toFixed(4)),
      errors: opts.signals.errorCount,
      loop_detected: opts.signals.loopDetected,
      stagnant_ticks: opts.signals.stagnantTicks,
      replans: `${opts.signals.replans}/${opts.signals.maxReplans}`,
      broken_tools: opts.signals.brokenTools,
      ...(opts.signals.needsHuman ? { needs_human: true } : {}),
      ...(opts.signals.guardrailDenials?.total ? { guardrail_denials: opts.signals.guardrailDenials } : {}),
      ...(opts.signals.toolDiagnoses?.length
        ? { tool_diagnoses: opts.signals.toolDiagnoses.map((d) => ({ tool: d.tool, cause: d.label, needs_human: d.needsHuman, fix: d.explanation?.fix ?? d.advice })) }
        : {}),
      ...(opts.signals.errorCauses?.length ? { error_causes: opts.signals.errorCauses } : {}),
    },
    progress: opts.progress
      ? { steps: `${opts.progress.todos_done}/${opts.progress.todos_total}`, deliverables: opts.progress.deliverables, approaches: opts.progress.tool_sigs }
      : undefined,
    checks: opts.verdict?.results.map((r) => ({
      label: r.label, pass: r.pass, skipped: r.skipped ?? false,
      required: r.required, deterministic: r.deterministic, detail: r.detail,
    })),
    verdict: opts.verdict ? (opts.verdict.pass ? "pass" : "fail") : undefined,
  };
}

// ---------------------------------------------------------------------------
// Claims backed by evidence
// ---------------------------------------------------------------------------
//
// The most damaging failure of an agent is not an error, it is a FALSE
// SUCCESS: « j'ai envoyé l'email au client » when no send ever happened — the
// call failed, was never made, or is still waiting for approval. The contract
// checks deliverables and criteria; nothing checked that the side effects the
// final answer CLAIMS are backed by a successful tool call. This does, without
// a model: claims are recognised by family (send, publish, deploy, schedule,
// record update, merge, payment), negated or hedged sentences are ignored
// (« brouillon prêt à envoyer », « en attente de validation »), and evidence is
// a successful call whose name or arguments belong to the same family.

export interface ToolTrailEntry { name: string; args: string; ok: boolean; result: string }

/** Every tool call of the transcript with its outcome (paired by id). */
export function toolTrail(messages: ChatMessage[]): ToolTrailEntry[] {
  const results = new Map<string, string>();
  for (const m of messages) {
    const id = (m as { tool_call_id?: string }).tool_call_id;
    if (m.role === "tool" && id) results.set(id, String(m.content ?? ""));
  }
  const out: ToolTrailEntry[] = [];
  for (const m of messages) {
    for (const c of (m as { tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> }).tool_calls ?? []) {
      const result = c.id ? results.get(c.id) ?? "" : "";
      out.push({
        name: c.function?.name ?? "",
        args: String(c.function?.arguments ?? "").slice(0, 600),
        result: result.slice(0, 300),
        ok: !!result && !/^\s*(ERROR|ERREUR|ACCESS DENIED|ACCÈS REFUSÉ)/i.test(result)
          && !/en attente (d'|de )?(approbation|validation)|awaiting approval|pending approval/i.test(result.slice(0, 300)),
      });
    }
  }
  return out;
}

const CLAIM_FAMILIES: Array<{ family: string; label: string; claim: RegExp; evidence: RegExp }> = [
  {
    family: "send", label: "un envoi",
    claim: /\b(j'ai|je viens d'|nous avons|on a)\s+(bien\s+)?(envoy|transmis|expédi|relanc)|\b(e-?mails?|mails?|messages?|relances?|invitations?)\s+(a|ont)\s+(bien\s+)?été\s+(envoy|transmis|expédi)|\b(i|we)\s+(have\s+|just\s+)?(sent|emailed|messaged)\b/i,
    evidence: /send|email|mail|message|slack|teams|notify|notification|smtp|gmail|outlook|post_message|chat\.post/i,
  },
  {
    family: "publish", label: "une publication",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?publi|\b(a|ont)\s+(bien\s+)?été\s+publi|\b(i|we)\s+(have\s+)?(published|posted)\b/i,
    evidence: /publish|post|linkedin|twitter|social|cms|wordpress|webflow|marketing-publish/i,
  },
  {
    family: "deploy", label: "un déploiement",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?(déploy|mis en production|mis en ligne)|\b(a|ont)\s+(bien\s+)?été\s+(déploy|mis en ligne|mis en production)|\b(i|we)\s+(have\s+)?deployed\b/i,
    evidence: /deploy|release|vercel|netlify|runner|sandbox|ops_|managed/i,
  },
  {
    family: "schedule", label: "une planification",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?(planifi|programm|réserv)|\b(a|ont)\s+(bien\s+)?été\s+(planifi|programm|réserv)|\b(i|we)\s+(have\s+)?(scheduled|booked)\b/i,
    evidence: /schedul|calendar|event|meeting|book|mission|cron|workflow|reminder|agenda/i,
  },
  {
    family: "record", label: "une mise à jour d'enregistrement",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?(mis à jour|modifié)\s+(le|la|les|l')\s*(fiche|contact|deal|ticket|crm|enregistrement|work item|tâche|issue)|\b(i|we)\s+(have\s+)?updated\s+the\s+(record|contact|deal|ticket|crm|issue)/i,
    evidence: /crm|hubspot|salesforce|pipedrive|tracker|ticket|issue|linear|jira|record|contact|deal|update|manage_projects|notion|airtable|composio|connector/i,
  },
  {
    family: "merge", label: "une fusion de code",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?(fusionné|mergé)|\b(a|ont)\s+(bien\s+)?été\s+(fusionn|merg)|\b(i|we)\s+(have\s+)?merged\b/i,
    evidence: /vibe|github|pull|merge|repo|git/i,
  },
  {
    family: "pay", label: "un paiement",
    claim: /\b(j'ai|nous avons|on a)\s+(bien\s+)?(payé|réglé|remboursé|effectué le virement)|\b(i|we)\s+(have\s+)?(paid|refunded)\b/i,
    evidence: /pay|refund|stripe|invoice|transfer|billing/i,
  },
];

/** A sentence that negates or defers the action is not a claim of success. */
const HEDGED = /\b(pas|jamais|non|aucun|brouillon|draft|prêt[es]? à|ready to|à valider|à envoyer|à publier|en attente|attend|pending|ne peux|n'ai|n'a|not|never|won't|can't|could not|would|pourrai|pourriez|souhaitez|voulez|peux-tu|veux-tu|si tu|if you)\b/i;

export interface UnbackedClaim { family: string; label: string; quote: string }

/** Side-effect claims of the final answer that no successful call backs. */
export function findUnbackedClaims(finalText: string, trail: ToolTrailEntry[]): UnbackedClaim[] {
  const text = String(finalText ?? "");
  if (text.length < 12) return [];
  const sentences = text.split(/(?<=[.!?\n])\s+/).map((x) => x.trim()).filter(Boolean);
  const out: UnbackedClaim[] = [];
  for (const f of CLAIM_FAMILIES) {
    const sentence = sentences.find((x) => f.claim.test(x) && !HEDGED.test(x));
    if (!sentence) continue;
    const backed = trail.some((t) => t.ok && f.evidence.test(`${t.name} ${t.args}`));
    if (!backed) out.push({ family: f.family, label: f.label, quote: sentence.replace(/\s+/g, " ").slice(0, 160) });
  }
  return out;
}

/** The gap fed back into the loop for each unbacked claim. */
export function unbackedClaimGap(c: UnbackedClaim): string {
  return `Ta réponse affirme ${c.label} (« ${c.quote} ») mais aucun appel d'outil RÉUSSI de ce travail ne le prouve. Soit tu exécutes réellement l'action avec l'outil adapté, soit tu corriges ta réponse pour dire exactement où elle en est (brouillon prêt, en attente de validation, impossible et pourquoi). N'annonce jamais une action non faite.`;
}

// ---------------------------------------------------------------------------
// Step-level evidence
// ---------------------------------------------------------------------------

/** How many tool RESULTS the transcript holds since the last update_todos call.
 *  Seeds the per-tick evidence counter so a step completed at the end of tick N
 *  can still be closed at the start of tick N+1 — the evidence is in the
 *  transcript, not in the (rebuilt) tool context. */
export function evidenceSinceLastTodos(messages: ChatMessage[]): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const calls = (m as { tool_calls?: Array<{ function?: { name?: string } }> }).tool_calls ?? [];
    if (calls.some((c) => c.function?.name === "update_todos")) break;
    if (m.role === "tool" && !String(m.content ?? "").startsWith("ERROR")) count++;
  }
  return count;
}

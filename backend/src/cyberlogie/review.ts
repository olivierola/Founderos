// La relecture d'une branche par l'agent relecteur de l'équipe (ou, à défaut,
// l'architecte), avant la revue humaine. Il lit le diff, les consignes de la
// tâche, le résultat de la CI, et rend un verdict avec des remarques classées
// (bloquante, majeure, mineure). Les remarques bloquantes et majeures peuvent
// repartir à l'agent de la tâche (pilote automatique).

import { appPaths } from "./config.ts";
import { diffText } from "./git.ts";
import { closeAgentRun, newTally, openAgentRun } from "./pilot.ts";
import { admin, type AiReview, type AppRow, type CiRunRow, type TaskRow } from "./store.ts";

const TOOL = {
  name: "submit_review",
  description: "Rend le verdict de la relecture et les remarques.",
  parameters: {
    type: "object",
    required: ["verdict", "summary", "comments"],
    properties: {
      verdict: { type: "string", enum: ["approve", "changes"], description: "approve : fusionnable en l'état (des remarques mineures possibles). changes : au moins une remarque bloquante ou majeure." },
      summary: { type: "string", description: "Deux à quatre phrases : ce que fait la branche, sa qualité, le risque principal." },
      comments: {
        type: "array",
        items: {
          type: "object",
          required: ["severity", "comment"],
          properties: {
            file: { type: "string" },
            line: { type: "number" },
            severity: { type: "string", enum: ["blocker", "major", "minor"] },
            comment: { type: "string", description: "Le défaut et la correction attendue, en une ou deux phrases." },
          },
        },
      },
    },
  },
};

export async function reviewerOf(app: AppRow): Promise<{ id: string | null; name: string; persona: string }> {
  const { data } = await admin().from("cl_app_agents").select("agent_id, role").eq("app_id", app.id);
  const team = (data ?? []) as Array<{ agent_id: string; role: string }>;
  const pick = team.find((t) => t.role === "reviewer") ?? team.find((t) => t.role === "architect") ?? team.find((t) => t.role === "qa");
  if (!pick) return { id: null, name: "Relecteur Cyberlogie", persona: "" };
  const { data: a } = await admin().from("internal_agents").select("name, persona, instructions").eq("id", pick.agent_id).maybeSingle();
  const row = a as { name?: string; persona?: string | null; instructions?: string | null } | null;
  return { id: pick.agent_id, name: row?.name ?? "Relecteur", persona: [row?.persona, row?.instructions].filter((x) => x && x.trim()).join("\n\n").slice(0, 3000) };
}

/** Relit la branche d'une tâche. Lève si le moteur d'agents n'est pas là. */
export async function reviewTask(app: AppRow, task: TaskRow, ci: CiRunRow | null, rules: string, onNotice?: (text: string) => void): Promise<AiReview> {
  const { ephemeral } = await import("../harness/ephemeral.ts");
  const reviewer = await reviewerOf(app);
  const diff = task.base_sha && task.head_sha ? await diffText(appPaths(app.id).repo, task.base_sha, task.head_sha, 80_000) : "";
  const box: { result: Partial<AiReview> | null } = { result: null };
  const tally = newTally();
  const runId = await openAgentRun(app, reviewer.id, `Relecture : ${task.title}`, null);
  try {
    // Le palier lourd d'abord ; s'il échoue (délai, fournisseur), une seconde
    // tentative sur le palier standard plutôt qu'une revue sans relecture.
    const attempt = (tier: "heavy" | "standard", timeoutMs: number) => ephemeral({
      family: "cyberlogie-review",
      tier,
      maxSteps: 4,
      timeoutMs,
      system: [
        `Tu es ${reviewer.name}, relecteur de code dans Cyberlogie (suite Cyber), sur l'application « ${app.name} ».`,
        reviewer.persona,
        "Tu relis la branche d'un autre agent avant qu'une personne décide de la fusionner. Sois précis et utile : correction, sécurité (isolation par organisation, validation des entrées, permissions), migrations, tests, respect des règles du template. Pas de remarques de goût.",
        `Règles du template :\n${rules.slice(0, 6000)}`,
        "Appelle submit_review une seule fois. Français, sans tirets longs.",
      ].filter(Boolean).join("\n\n"),
      messages: [{
        role: "user",
        content: [
          `Tâche : ${task.title}`,
          `Consignes données à l'agent :\n${task.prompt.slice(0, 4000)}`,
          task.summary ? `Résumé de l'agent :\n${task.summary.slice(0, 3000)}` : "",
          `CI : ${ci ? `${ci.status} (${(ci.steps ?? []).map((s) => `${s.name} ${s.status}`).join(", ")})` : "non lancée"}`,
          task.locked_violations.length ? `Fichiers du noyau verrouillé touchés : ${task.locked_violations.join(", ")}` : "",
          task.destructive_migrations.length ? `Migrations destructives : ${task.destructive_migrations.join(", ")}` : "",
          `Le diff (par rapport à main) :\n${diff || "(vide)"}`,
        ].filter(Boolean).join("\n\n"),
      }],
      tools: [TOOL],
      onNotice,
      executor: async (name, args) => {
        if (name !== "submit_review") return "outil inconnu";
        box.result = args as Partial<AiReview>;
        return "Relecture reçue.";
      },
      usage: { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_review", metadata: { app_id: app.id, task_id: task.id, agent_id: reviewer.id } },
    });
    let r: Awaited<ReturnType<typeof attempt>>;
    try {
      r = await attempt("heavy", 4 * 60_000);
      if (!box.result?.verdict) throw new Error("pas de verdict");
    } catch (e) {
      onNotice?.(`première tentative sans verdict (${e instanceof Error ? e.message : String(e)}), nouvel essai sur le palier standard`);
      box.result = null;
      r = await attempt("standard", 3 * 60_000);
    }
    tally.cost = r.costUsd;
    tally.tokensIn = r.usage.prompt_tokens;
    tally.tokensOut = r.usage.completion_tokens;
    const got = box.result;
    if (!got?.verdict) throw new Error("le relecteur n'a pas rendu de verdict");
    const comments = (Array.isArray(got.comments) ? got.comments : []).slice(0, 30).map((c) => ({
      file: c.file ? String(c.file).slice(0, 300) : undefined,
      line: Number.isFinite(Number(c.line)) ? Number(c.line) : undefined,
      severity: (["blocker", "major", "minor"].includes(String(c.severity)) ? c.severity : "minor") as "blocker" | "major" | "minor",
      comment: String(c.comment ?? "").slice(0, 1200),
    })).filter((c) => c.comment);
    const verdict = got.verdict === "changes" || comments.some((c) => c.severity === "blocker") ? "changes" : "approve";
    const review: AiReview = { verdict, summary: String(got.summary ?? "").slice(0, 2000), comments, agent_id: reviewer.id, agent_name: reviewer.name, at: new Date().toISOString() };
    await closeAgentRun(runId, { ok: true, tally, output: `${verdict === "approve" ? "Favorable" : "Changements demandés"} : ${review.summary}` });
    return review;
  } catch (e) {
    await closeAgentRun(runId, { ok: false, tally, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** Les remarques à renvoyer à l'agent, en consignes. */
export function reviewNote(review: AiReview): string {
  const lines = review.comments
    .filter((c) => c.severity !== "minor")
    .map((c) => `- [${c.severity === "blocker" ? "bloquant" : "majeur"}]${c.file ? ` ${c.file}${c.line ? `:${c.line}` : ""}` : ""} : ${c.comment}`);
  return [`Relecture de ${review.agent_name} : ${review.summary}`, ...lines].join("\n");
}

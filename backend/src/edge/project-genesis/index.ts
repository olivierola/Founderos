import { defineHandler } from "../../compat/index.ts";

// project-genesis : d'une phrase au plan d'un projet complet (équipe d'agents,
// espace, machine, apps, hypothèses). La construction elle-même est faite par
// l'écran, étape par étape, avec les fonctions existantes (projet, espace,
// team_deploy, machines), pour que la personne la voie avancer.
//
// Body : { action: "plan", workspace_id, brief, answers?: [{ question, answer }] }
// Le rôle « member » suffit, comme pour créer un projet.

import { handleCors, jsonResponse } from "../_shared/cors.ts";
import { createServiceClient } from "../_shared/supabase-admin.ts";
import { requireWorkspaceMember } from "../_shared/authz.ts";
import { planProject } from "../_shared/project-genesis.ts";

export default defineHandler(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  if (req.method !== "POST") return jsonResponse({ error: "POST attendu." }, { status: 405 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (body.action !== "plan") return jsonResponse({ error: "action : plan" }, { status: 400 });

  const workspaceId = String(body.workspace_id ?? "");
  const auth = await requireWorkspaceMember(req, workspaceId, "member");
  if (!auth.ok) return auth.response;

  const brief = String(body.brief ?? "").trim().slice(0, 2000);
  if (brief.length < 8) return jsonResponse({ error: "Décrivez en une ou deux phrases ce que le projet doit accomplir." }, { status: 400 });
  const answers = (Array.isArray(body.answers) ? body.answers : []).slice(0, 8).map((a) => {
    const o = (a ?? {}) as Record<string, unknown>;
    return { question: String(o.question ?? "").slice(0, 200), answer: String(o.answer ?? "").slice(0, 400) };
  });

  try {
    const plan = await planProject({ admin: createServiceClient(), workspaceId, brief, answers });
    return jsonResponse({ ok: true, ...plan });
  } catch (e) {
    return jsonResponse({ error: e instanceof Error ? e.message : "plan impossible" }, { status: 400 });
  }
});

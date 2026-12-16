// La spec : un brief en langage naturel, l'agent produit de l'équipe écrit la
// spec et la découpe en tâches (brouillons), chacune pour un rôle de l'équipe.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { appPaths } from "./config.ts";
import { listTree } from "./git.ts";
import { enqueueTask, ROLE_GUIDE } from "./agents.ts";
import { admin, getApp, insert, taskEvent, type AppRow } from "./store.ts";
import { ROLES } from "./apps.ts";

export interface SpecRow { id: string; app_id: string; brief: string; content: string | null; status: string; agent_id: string | null; error: string | null; created_at: string }

const TOOL = {
  name: "submit_spec",
  description: "Rend la spec (markdown) et les tâches à confier aux agents de l'équipe.",
  parameters: {
    type: "object",
    required: ["spec_markdown", "tasks"],
    properties: {
      spec_markdown: { type: "string", description: "La spec : objectif, user stories avec critères d'acceptation, tables, pages, hors périmètre." },
      tasks: {
        type: "array",
        description: "De 1 à 8 tâches, dans l'ordre où les faire. Chacune livrable seule, testable, sur une branche.",
        items: {
          type: "object",
          required: ["title", "prompt", "role"],
          properties: {
            title: { type: "string", description: "Court, à l'infinitif (« Ajouter la gestion des clients »)." },
            prompt: { type: "string", description: "Les consignes complètes pour l'agent : quoi, où (dossiers), critères d'acceptation, tests attendus." },
            role: { type: "string", enum: [...ROLES] },
            after: { type: "array", items: { type: "number" }, description: "Les numéros (à partir de 1) des tâches de cette liste à fusionner avant celle-ci. Vide si elle peut partir tout de suite." },
          },
        },
      },
    },
  },
};

async function existingFeatures(app: AppRow): Promise<string> {
  const tree = await listTree(appPaths(app.id).repo, app.default_branch).catch(() => []);
  const dirs = tree.filter((e) => e.type === "tree" && /^src\/(features|app\/app)\/[^/]+$/.test(e.path)).map((e) => e.path);
  return dirs.join("\n") || "(aucune)";
}

export async function createSpec(appId: string, brief: string, userId: string, agentId?: string | null): Promise<SpecRow> {
  const app = await getApp(appId);
  if (!brief.trim()) throw new Error("décrivez ce que vous voulez construire");
  const { data: team } = await admin().from("cl_app_agents").select("agent_id, role").eq("app_id", app.id);
  const members = (team ?? []) as Array<{ agent_id: string; role: string }>;
  const product = agentId ?? (members.find((m) => m.role === "product") ?? members.find((m) => m.role === "architect") ?? members[0])?.agent_id ?? null;
  const spec = await insert<SpecRow>("cl_specs", { app_id: app.id, brief: brief.trim(), status: "drafting", agent_id: product, created_by: userId });
  void draft(spec, app, members, userId).catch(async (e) => {
    await admin().from("cl_specs").update({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 2000), updated_at: new Date().toISOString() }).eq("id", spec.id);
  });
  return spec;
}

async function draft(spec: SpecRow, app: AppRow, team: Array<{ agent_id: string; role: string }>, userId: string) {
  const { ephemeral } = await import("../harness/ephemeral.ts");
  const rules = await readFile(path.join(appPaths(app.id).repo, "AGENTS.md"), "utf8").catch(() => "");
  let persona = "";
  if (spec.agent_id) {
    const { data } = await admin().from("internal_agents").select("name, persona").eq("id", spec.agent_id).maybeSingle();
    const a = data as { name?: string; persona?: string | null } | null;
    persona = a ? `Tu es ${a.name}.${a.persona ? ` ${a.persona}` : ""}` : "";
  }
  const roles = [...new Set(team.map((t) => t.role))];
  type Submitted = { spec_markdown?: string; tasks?: Array<{ title: string; prompt: string; role: string; after?: number[] }> };
  const box: { result: Submitted | null } = { result: null };
  await ephemeral({
    family: "cyberlogie-spec",
    tier: "heavy",
    maxSteps: 4,
    timeoutMs: 5 * 60_000,
    system: [
      persona,
      ROLE_GUIDE.product,
      `L'application « ${app.name} » part du template Cyber Base : le socle (comptes, organisations, rôles, paiements Stripe, e-mails, API, audit) existe déjà, ne le replanifie pas.`,
      `Fonctionnalités déjà présentes :\n${await existingFeatures(app)}`,
      `Règles de construction :\n${rules}`,
      `Rôles disponibles dans l'équipe : ${roles.length ? roles.join(", ") : "fullstack"}. Attribue chaque tâche à l'un d'eux.`,
      "Les tâches sans dépendance entre elles partent en parallèle, chacune sur sa branche : déclare avec `after` celles qui ont besoin du travail d'une autre (une page sur une table créée par une autre tâche, par exemple). Pas de dépendance inutile.",
      "Appelle submit_spec une seule fois avec la spec et les tâches. Tout en français, titres compris, sans tirets longs. Ce que la demande ne précise pas (page publique ou réservée aux comptes, par exemple), choisis le plus probable et écris-le dans une section « Hypothèses ».",
    ].filter(Boolean).join("\n\n"),
    messages: [{ role: "user", content: spec.brief }],
    tools: [TOOL],
    executor: async (name, args) => {
      if (name !== "submit_spec") return "outil inconnu";
      box.result = args as Submitted;
      return "Spec reçue.";
    },
    usage: { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_spec" },
  });
  const r = box.result;
  if (!r?.spec_markdown || !Array.isArray(r.tasks) || !r.tasks.length) throw new Error("l'agent produit n'a pas rendu de spec");
  const known = new Set(roles.length ? roles : ["fullstack"]);
  const list = r.tasks.slice(0, 8);
  const ids: string[] = [];
  for (const [i, t] of list.entries()) {
    const role = known.has(t.role) ? t.role : (known.has("fullstack") ? "fullstack" : [...known][0]!);
    const after = (Array.isArray(t.after) ? t.after : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= i).map((n) => ids[n - 1]!).filter(Boolean);
    const row = await insert<{ id: string }>("cl_tasks", {
      app_id: app.id, spec_id: spec.id, title: String(t.title).slice(0, 200), prompt: String(t.prompt).slice(0, 8000), role,
      agent_id: team.find((m) => m.role === role)?.agent_id ?? null, status: "draft", position: i, created_by: userId,
      depends_on: [...new Set(after)],
    });
    ids.push(row.id);
  }
  await admin().from("cl_specs").update({ status: "ready", content: r.spec_markdown, updated_at: new Date().toISOString() }).eq("id", spec.id);
}

/** Valide la spec : ses tâches en brouillon partent (chacune attend ses dépendances). */
export async function approveSpec(specId: string, userId: string): Promise<number> {
  const { data: spec } = await admin().from("cl_specs").select("*").eq("id", specId).maybeSingle();
  const row = spec as SpecRow | null;
  if (!row) throw new Error("spec introuvable");
  if (row.status !== "ready" && row.status !== "approved") throw new Error("la spec n'est pas prête");
  await admin().from("cl_specs").update({ status: "approved", approved_by: userId, approved_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", specId);
  const { data } = await admin().from("cl_tasks").select("id, status, depends_on").eq("spec_id", specId).order("position");
  const all = (data ?? []) as Array<{ id: string; status: string; depends_on: string[] | null }>;
  // Une tâche retirée de la spec avant validation ne bloque pas celles qui en dépendaient.
  const removed = new Set(all.filter((t) => t.status === "cancelled" || t.status === "rejected").map((t) => t.id));
  const tasks = all.filter((t) => t.status === "draft");
  for (const t of tasks) {
    const deps = (t.depends_on ?? []).filter((d) => !removed.has(d));
    await admin().from("cl_tasks").update({ status: "queued", depends_on: deps, updated_at: new Date().toISOString() }).eq("id", t.id);
    await taskEvent(t.id, "status", "Spec validée : en file");
    enqueueTask(t.id);
  }
  return tasks.length;
}

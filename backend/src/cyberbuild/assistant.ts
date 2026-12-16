// La discussion d'un projet Cyberbuild : on parle au directeur artistique (à
// défaut, au premier agent de l'équipe). Il répond et agit : il lance des
// missions (des travaux répartis entre les agents), confie un travail, décline
// une œuvre dans d'autres formats, la fait critiquer, règle la charte, génère
// une image. Les images jointes lui sont décrites par la vision.
// Ce qui reste humain : valider une œuvre, supprimer.

import { stripLongDashes } from "../edge/_shared/reply-format.ts";
import { brandText, DISCIPLINES, PRESETS, ROLE_GUIDE, WORK_ROLES } from "./disciplines.ts";
import { createArtifact, sizeOf, writeVersion } from "./artifacts.ts";
import { attachAssets, generateAsset, imagesAvailable, ownedAssets, referencesText, settle } from "./assets.ts";
import { activeMissionsText, cancelMission, createMission, declineArtifact, listMissions, type Step } from "./orchestrator.ts";
import { cancelJob, createJob, critiqueArtifact, jobLoad, reviseJob } from "./jobs.ts";
import { admin, getArtifact, getJob, getProject, insert, latestVersion, updateProject, type Brand, type JobRow, type ProjectRow } from "./store.ts";

export interface MessageRow {
  id: number; project_id: string; role: "user" | "assistant"; kind: "reply" | "update"; content: string;
  actions: Array<{ name: string; args: Record<string, unknown>; result: string }>; asset_ids: string[]; mission_id: string | null;
  user_id: string | null; agent_id: string | null; created_at: string;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const presetEnum = { type: "string", enum: Object.keys(PRESETS) };
const formatEnum = { type: "string", enum: ["svg", "html", "diagram", "scene3d", "image"] };

const STEP = obj({
  key: str("Une clé courte et unique : logo, carte, post…"),
  title: str("Court, à l'infinitif"),
  role: { type: "string", enum: [...WORK_ROLES] },
  prompt: str("La consigne créative complète : intention, contenu (textes mot pour mot), composition, style, contraintes"),
  name: str("Le nom de l'œuvre à créer"), format: formatEnum, preset: presetEnum,
  artifact_id: str("Ou : l'œuvre existante à reprendre"),
  depends_on: { type: "array", items: { type: "string" }, description: "Les clés des étapes dont l'œuvre sert de base" },
  refs: { type: "array", items: { type: "string" }, description: "Les images utiles (défaut : celles du message)" },
  agent: str("Optionnel : le nom d'un agent précis"),
}, ["key", "title", "role", "prompt"]);

const TOOLS = [
  { name: "project_overview", description: "L'état du projet : équipe, charte, œuvres, travaux, missions.", parameters: obj({}) },
  {
    name: "orchestrate",
    description: "Lance une MISSION : des travaux confiés aux agents selon leur rôle, chacun produisant ou reprenant une œuvre, avec leurs dépendances (une œuvre qui sert de base à une autre). Les travaux indépendants partent ensemble. À préférer dès qu'une demande produit plus d'une œuvre (identité, campagne, variantes, déclinaisons).",
    parameters: obj({ title: str("Le nom de la mission"), goal: str("L'intention commune : direction créative, palette, typographies, ton, messages, ce que toutes les œuvres partagent"), steps: { type: "array", items: STEP } }, ["title", "goal", "steps"]),
  },
  {
    name: "create_job", description: "Confie UN travail à un agent : créer une œuvre (format et préset) ou en reprendre une (artifact_id).",
    parameters: obj({
      title: str("Court, à l'infinitif"), prompt: str("La consigne créative complète"), role: { type: "string", enum: [...WORK_ROLES] },
      name: str("Le nom de l'œuvre à créer"), format: formatEnum, preset: presetEnum, artifact_id: str("Ou l'œuvre à reprendre"),
      refs: { type: "array", items: { type: "string" }, description: "Les images utiles (défaut : celles du message)" },
    }, ["title", "prompt", "role"]),
  },
  {
    name: "decline", description: "Décline une œuvre dans d'autres formats (un travail par format, en parallèle, chacun part de l'original).",
    parameters: obj({ artifact_id: str(""), presets: { type: "array", items: presetEnum }, instructions: str("Ce qui doit changer ou rester d'un format à l'autre") }, ["artifact_id", "presets"]),
  },
  { name: "list_artifacts", description: "Les œuvres du projet.", parameters: obj({}) },
  { name: "read_artifact", description: "Le contenu d'une œuvre (dernière version).", parameters: obj({ artifact_id: str("") }, ["artifact_id"]) },
  { name: "critique", description: "Fait critiquer le rendu d'une œuvre (vision) : note, points forts, défauts.", parameters: obj({ artifact_id: str("") }, ["artifact_id"]) },
  { name: "list_jobs", description: "Les travaux récents et leur état.", parameters: obj({ status: str("draft, queued, running, review, approved, failed, rejected, cancelled (vide : tous)") }) },
  { name: "get_job", description: "Un travail en détail : consigne, résumé, critique, fil.", parameters: obj({ job_id: str("") }, ["job_id"]) },
  { name: "revise_job", description: "Renvoie un travail à son agent avec des remarques.", parameters: obj({ job_id: str(""), note: str("") }, ["job_id", "note"]) },
  { name: "cancel_job", description: "Annule un travail en file ou en cours.", parameters: obj({ job_id: str("") }, ["job_id"]) },
  { name: "missions", description: "Les missions récentes et leurs travaux.", parameters: obj({}) },
  { name: "cancel_mission", description: "Annule une mission.", parameters: obj({ mission_id: str("") }, ["mission_id"]) },
  {
    name: "set_brand", description: "Règle la charte du projet (ce qui n'est pas donné ne change pas).",
    parameters: obj({
      colors: { type: "array", items: obj({ name: str(""), hex: str("#rrggbb") }, ["name", "hex"]) },
      heading_font: str("La police des titres (Google Fonts de préférence)"), body_font: str("La police du texte"), tone: str("Le ton"), rules: str("Les règles d'usage"),
      logo_image_id: str("Une image du projet à prendre pour logo"),
    }),
  },
  { name: "generate_image", description: "Génère une image et en fait une œuvre du projet (photo, illustration peinte, ambiance).", parameters: obj({ prompt: str("Consigne visuelle précise, sans texte dans l'image"), ratio: { type: "string", enum: ["1:1", "16:9", "9:16", "4:3"] }, name: str("") }, ["prompt"]) },
  { name: "references", description: "Les images de référence du projet, décrites par la vision.", parameters: obj({}) },
];

const READ_ONLY = new Set(["project_overview", "list_artifacts", "read_artifact", "critique", "list_jobs", "get_job", "missions", "references"]);
const clip = (s: string, n = 6000) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} caractères de plus)` : s);
const json = (v: unknown) => clip(JSON.stringify(v, null, 1));
const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : []);

export async function lead(p: ProjectRow): Promise<{ id: string | null; name: string; role: string; persona: string }> {
  const { data } = await admin().from("cb_project_agents").select("agent_id, role").eq("project_id", p.id);
  const team = (data ?? []) as Array<{ agent_id: string; role: string }>;
  const pick = team.find((t) => t.role === "director") ?? team[0];
  if (!pick) return { id: null, name: "Direction artistique", role: "director", persona: "" };
  const { data: a } = await admin().from("internal_agents").select("name, persona, instructions, soul").eq("id", pick.agent_id).maybeSingle();
  const row = a as { name?: string; persona?: string | null; instructions?: string | null; soul?: string | null } | null;
  return { id: pick.agent_id, name: row?.name ?? "Agent", role: pick.role, persona: [row?.soul, row?.persona, row?.instructions].filter((x) => x && x.trim()).join("\n\n").slice(0, 3000) };
}

async function teamText(p: ProjectRow): Promise<string> {
  const { data } = await admin().from("cb_project_agents").select("role, agent:internal_agents(name)").eq("project_id", p.id);
  const rows = (data ?? []) as unknown as Array<{ role: string; agent: { name: string } | null }>;
  return rows.length ? rows.map((r) => `${r.agent?.name ?? "?"} (${r.role})`).join(", ") : "aucun agent affecté (les travaux passent par l'agent par défaut)";
}

/** Un identifiant du projet, même mal recopié par le modèle : l'exact, sinon le seul qui partage ses 8 premiers caractères. */
async function closestId(table: "cb_artifacts" | "cb_jobs", p: ProjectRow, id: unknown): Promise<string> {
  const raw = String(id ?? "").trim().toLowerCase();
  const { data } = await admin().from(table).select("id").eq("project_id", p.id);
  const all = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (all.includes(raw)) return raw;
  const near = raw.length >= 8 ? all.filter((x) => x.startsWith(raw.slice(0, 8))) : [];
  if (near.length === 1) return near[0]!;
  throw new Error(`${table === "cb_jobs" ? "travail" : "œuvre"} introuvable dans ce projet (${raw.slice(0, 40) || "aucun identifiant"}) : vérifie avec ${table === "cb_jobs" ? "list_jobs" : "list_artifacts"}`);
}

async function sameProjectJob(p: ProjectRow, id: unknown): Promise<JobRow> {
  return getJob(await closestId("cb_jobs", p, id));
}

async function sameProjectArtifact(p: ProjectRow, id: unknown) {
  return getArtifact(await closestId("cb_artifacts", p, id));
}

const RUNNING = "Le travail tourne en arrière-plan : n'attends pas son résultat. Réponds maintenant à la personne (ce qui est lancé, par qui, ce qu'elle verra) ; tu recevras un compte rendu quand il sera prêt.";

function executor(p: ProjectRow, userId: string, ctx: { leadId: string | null; assets: string[]; launched?: number }) {
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    const project = await getProject(p.id);
    // Après un lancement, le directeur ne surveille pas : il répond.
    if (ctx.launched && (name === "get_job" || name === "list_jobs" || name === "missions")) {
      ctx.launched++;
      if (ctx.launched > 2) return RUNNING;
    }
    switch (name) {
      case "project_overview": {
        const [{ data: arts }, { data: jobs }] = await Promise.all([
          admin().from("cb_artifacts").select("id, name, format, preset, version, status").eq("project_id", p.id).neq("status", "archived").order("position"),
          admin().from("cb_jobs").select("id, title, status, role").eq("project_id", p.id).order("created_at", { ascending: false }).limit(30),
        ]);
        return json({
          project: { name: project.name, discipline: DISCIPLINES[project.discipline]?.label, description: project.description },
          brand: brandText(project.brand) || "aucune charte", team: await teamText(project), agents: jobLoad(),
          artifacts: arts ?? [], jobs: jobs ?? [], missions: await activeMissionsText(p.id),
        });
      }
      case "orchestrate": {
        const steps = (Array.isArray(args.steps) ? args.steps : []) as Step[];
        const refs = (await ownedAssets(p.workspace_id, ctx.assets)).map((a) => a.id);
        const { mission, jobs } = await createMission(project, { title: String(args.title ?? ""), goal: String(args.goal ?? ""), steps: steps.map((s) => ({ ...s, refs: s.refs ? ids(s.refs) : undefined })), assetIds: refs, agentId: ctx.leadId, userId });
        ctx.launched ??= 1;
        return json({ mission: mission.id, jobs: jobs.map((j) => ({ id: j.id, title: j.title, role: j.role, artifact_id: j.artifact_id, waits_for: j.depends_on.length })), note: "lancée ; tu rendras compte au fil de l'eau" });
      }
      case "create_job": {
        const refs = (await ownedAssets(p.workspace_id, args.refs ? ids(args.refs) : ctx.assets)).map((a) => a.id);
        const job = await createJob(project, {
          title: String(args.title ?? ""), prompt: String(args.prompt ?? ""), role: String(args.role ?? "designer"), artifactId: args.artifact_id ? String(args.artifact_id) : null,
          name: args.name ? String(args.name) : undefined, format: args.format ? String(args.format) : undefined, preset: args.preset ? String(args.preset) : undefined, assetIds: refs, userId,
        });
        ctx.launched ??= 1;
        return json({ job: job.id, artifact_id: job.artifact_id, status: job.status, note: RUNNING });
      }
      case "decline": {
        const src = await sameProjectArtifact(p, args.artifact_id);
        ctx.launched ??= 1;
        const { mission, jobs } = await declineArtifact(project, src, { presets: Array.isArray(args.presets) ? args.presets.map(String) : [], instructions: args.instructions ? String(args.instructions) : null, agentId: ctx.leadId, userId });
        return json({ mission: mission.id, jobs: jobs.map((j) => ({ id: j.id, title: j.title, artifact_id: j.artifact_id })) });
      }
      case "list_artifacts": {
        const { data } = await admin().from("cb_artifacts").select("id, name, format, width, height, unit, preset, version, status, parent_id").eq("project_id", p.id).neq("status", "archived").order("position");
        return json(data ?? []);
      }
      case "read_artifact": {
        const a = await sameProjectArtifact(p, args.artifact_id);
        const v = await latestVersion(a.id);
        if (!v && ctx.launched) return `« ${a.name} » est encore vide : son travail est en cours. ${RUNNING}`;
        const s = sizeOf(a);
        return `« ${a.name} » (${a.format}, ${s.width}×${s.height} ${s.unit}, ${a.status}), version ${v?.version ?? 0}\n\n${clip(v?.content ?? "(vide)", 12_000)}`;
      }
      case "critique": {
        const a = await sameProjectArtifact(p, args.artifact_id);
        const c = await critiqueArtifact(project, a, project.description ?? a.name);
        return c ? json(c) : "ERROR: rendu indisponible ici (ouvrir l'œuvre dans le Studio en donne une capture).";
      }
      case "list_jobs": {
        let q = admin().from("cb_jobs").select("id, title, status, role, artifact_id, attempts, critique, created_at").eq("project_id", p.id).order("created_at", { ascending: false }).limit(40);
        if (args.status) q = q.eq("status", String(args.status));
        const { data } = await q;
        return json(((data ?? []) as Array<Record<string, unknown>>).map((j) => ({ ...j, critique: (j.critique as { score?: number } | null)?.score ?? null })));
      }
      case "get_job": {
        const j = await sameProjectJob(p, args.job_id);
        const { data: events } = await admin().from("cb_job_events").select("kind, text").eq("job_id", j.id).order("id", { ascending: false }).limit(12);
        return json({ ...j, prompt: clip(j.prompt, 2000), events: ((events ?? []) as Array<{ kind: string; text: string }>).reverse().map((e) => `${e.kind} : ${e.text.slice(0, 240)}`) });
      }
      case "revise_job": { const j = await sameProjectJob(p, args.job_id); await reviseJob(j.id, String(args.note ?? "")); return "Renvoyé à l'agent."; }
      case "cancel_job": { const j = await sameProjectJob(p, args.job_id); await cancelJob(j.id); return "Annulé."; }
      case "missions": return json((await listMissions(p.id, 8)).map((m) => ({ id: m.id, title: m.title, status: m.status, jobs: m.jobs.map((j) => ({ id: j.id, title: j.title, status: j.status, score: j.critique?.score ?? null })) })));
      case "cancel_mission": {
        const { data } = await admin().from("cb_missions").select("project_id").eq("id", String(args.mission_id ?? "")).maybeSingle();
        if ((data as { project_id?: string } | null)?.project_id !== p.id) return "ERROR: mission introuvable.";
        return json(await cancelMission(String(args.mission_id)));
      }
      case "set_brand": {
        const b: Brand = { ...(project.brand ?? {}) };
        if (Array.isArray(args.colors)) b.colors = (args.colors as Array<{ name?: string; hex?: string }>).filter((c) => /^#[0-9a-f]{3,8}$/i.test(String(c.hex ?? ""))).map((c) => ({ name: String(c.name ?? "").slice(0, 40), hex: String(c.hex) })).slice(0, 12);
        if (args.heading_font || args.body_font) b.fonts = { ...(b.fonts ?? {}), ...(args.heading_font ? { heading: String(args.heading_font).slice(0, 60) } : {}), ...(args.body_font ? { body: String(args.body_font).slice(0, 60) } : {}) };
        if (typeof args.tone === "string") b.tone = args.tone.slice(0, 400);
        if (typeof args.rules === "string") b.rules = args.rules.slice(0, 1500);
        if (args.logo_image_id) {
          const [logo] = await ownedAssets(p.workspace_id, [args.logo_image_id]);
          if (logo) { b.logo_asset_id = logo.id; await admin().from("cb_assets").update({ kind: "logo", project_id: p.id }).eq("id", logo.id); }
        }
        await updateProject(p.id, { brand: b });
        return json({ brand: brandText(b) });
      }
      case "generate_image": {
        const img = await generateAsset({ workspaceId: p.workspace_id, projectId: p.id, userId, prompt: String(args.prompt ?? ""), ratio: String(args.ratio ?? "1:1"), name: String(args.name ?? "") });
        const ratio = String(args.ratio ?? "1:1");
        const [w, h] = ratio === "16:9" ? [1600, 900] : ratio === "9:16" ? [900, 1600] : ratio === "4:3" ? [1200, 900] : [1024, 1024];
        const a = await createArtifact(project, { name: String(args.name || "Image générée").slice(0, 80), format: "image", width: img.width ?? w, height: img.height ?? h, unit: "px", userId, discipline: "illustration" });
        await writeVersion(a.id, `cyber-asset:${img.id}`, { note: "Image générée", userId });
        await admin().from("cb_artifacts").update({ status: "review" }).eq("id", a.id);
        return json({ artifact_id: a.id, asset_id: img.id, model: img.model });
      }
      case "references": return (await referencesText(p.id)) || "Aucune référence.";
      default: return `ERROR: outil inconnu ${name}`;
    }
  };
}

export async function listMessages(projectId: string, before?: number): Promise<MessageRow[]> {
  let q = admin().from("cb_messages").select("*").eq("project_id", projectId).order("id", { ascending: false }).limit(60);
  if (before) q = q.lt("id", before);
  const { data } = await q;
  return ((data ?? []) as MessageRow[]).reverse();
}

export type ChatMode = "build" | "chat" | "plan";
export interface LiveTurn { user_message_id: number; started_at: string; agent_id: string | null; agent_name: string; mode: ChatMode; actions: MessageRow["actions"] }
const live = new Map<string, LiveTurn>();
export const liveTurn = (projectId: string): LiveTurn | null => live.get(projectId) ?? null;

const MODE_GUIDE: Record<ChatMode, string> = {
  build: "Mode Créer : agis. Plusieurs œuvres (identité, campagne, variantes, déclinaisons) : une mission avec orchestrate. Une seule œuvre ou une retouche : create_job. Lance sans demander la permission.",
  chat: "Mode Discuter : tu ne lances rien. Tu regardes, tu conseilles, tu proposes une direction courte. La personne repassera en mode Créer pour lancer.",
  plan: "Mode Direction : tu ne lances rien. Tu proposes une direction créative argumentée : intention, deux ou trois pistes (palette en hex, typographies, références de style, composition), les œuvres et formats à produire, et ta recommandation. La personne validera en mode Créer.",
};

export async function startChat(projectId: string, userId: string, text: string, mode: ChatMode = "build", assetIds: string[] = []): Promise<{ user: MessageRow; done: Promise<MessageRow> }> {
  const project = await getProject(projectId);
  const assets = await ownedAssets(project.workspace_id, assetIds);
  const content = (text.trim() || (assets.length ? "Voici des images." : "")).slice(0, 8000);
  if (!content) throw new Error("message vide");
  if (live.has(project.id)) throw new Error("le directeur artistique répond déjà : attendez la fin de sa réponse");
  const agent = await lead(project);
  const history = await listMessages(project.id);
  await attachAssets(project.id, assets);
  const user = await insert<MessageRow>("cb_messages", { project_id: project.id, role: "user", content, user_id: userId, asset_ids: assets.map((a) => a.id) });
  const turn: LiveTurn = { user_message_id: user.id, started_at: new Date().toISOString(), agent_id: agent.id, agent_name: agent.name, mode, actions: [] };
  live.set(project.id, turn);
  const done = answer(project, agent, userId, content, history, turn, assets.map((a) => a.id)).finally(() => live.delete(project.id));
  void done.catch((e) => console.warn("[cyberbuild] discussion :", e instanceof Error ? e.message : e));
  return { user, done };
}

async function answer(p: ProjectRow, agent: Awaited<ReturnType<typeof lead>>, userId: string, content: string, history: MessageRow[], turn: LiveTurn, assetIds: string[]): Promise<MessageRow> {
  const run = executor(p, userId, { leadId: agent.id, assets: assetIds });
  const images = await imagesAvailable();
  const tools = (turn.mode === "build" ? TOOLS : TOOLS.filter((t) => READ_ONLY.has(t.name))).filter((t) => t.name !== "generate_image" || images.ok);
  if (assetIds.length) await settle(assetIds);
  const seen = assetIds.length ? await referencesText(p.id, assetIds) : "";
  const d = DISCIPLINES[p.discipline] ?? DISCIPLINES.mixed;
  let reply = "";
  try {
    const { ephemeral } = await import("../harness/ephemeral.ts");
    const r = await ephemeral({
      family: "cyberbuild-director",
      tier: "standard",
      maxSteps: 12,
      timeoutMs: 4 * 60_000,
      system: [
        `Tu es ${agent.name}, le directeur artistique de l'équipe qui travaille sur le projet « ${p.name} » (${d.label})${p.description ? ` : ${p.description}` : ""} dans Cyberbuild, l'atelier de création de la suite Cyber.`,
        ROLE_GUIDE.director,
        agent.persona ? `Ta personnalité et tes consignes dans Cyberpo :\n${agent.persona}` : "",
        images.ok ? "" : `La génération d'images est indisponible (${images.reason}) : pas de format image ni de préset photo ; les illustrations se font en vectoriel (SVG, préset illustration).`,
        `L'équipe : ${await teamText(p)}.`,
        brandText(p.brand) ? `La charte :\n${brandText(p.brand)}` : "Pas encore de charte : propose-la (set_brand) dès que la direction est claire.",
        "Les formats d'œuvre : svg (logos, affiches, plans cotés, illustrations vectorielles), html (visuels marketing, posts, bannières, e-mailings), diagram (schémas Mermaid), scene3d (objets et scènes 3D), image (images générées). Les présets donnent la taille : " + Object.entries(PRESETS).map(([k, v]) => `${k} (${v.label})`).join(", ") + ".",
        "Tu orchestres plusieurs agents en parallèle : l'intention commune (goal) fixe ce que toutes les œuvres partagent ; chaque étape a une consigne créative précise (textes mot pour mot, composition, style). Pour des variantes, une étape par variante, avec des partis pris différents. Une œuvre qui sert de base à une autre est une dépendance.",
        "La personne voit le plan de travail à côté de toi : chaque œuvre apparaît dès que son travail est lancé. Les images qu'elle joint te sont décrites par la vision et partent avec les travaux.",
        MODE_GUIDE[turn.mode],
        "Ce qui reste à la personne : valider une œuvre (bouton Valider sur sa carte), supprimer. Français, phrases courtes, sans tirets longs. Une recommandation plutôt qu'une liste d'options.",
      ].filter(Boolean).join("\n\n"),
      messages: [
        ...history.slice(-16).map((m) => ({
          role: m.role,
          content: (m.kind === "update" ? "[compte rendu] " : "") + m.content + (m.asset_ids?.length ? `\n[${m.asset_ids.length} image(s) : ${m.asset_ids.join(", ")}]` : "") + (m.actions?.length ? `\n[actions : ${m.actions.map((a) => a.name).join(", ")}]` : ""),
        })),
        { role: "user" as const, content: seen ? `${content}\n\n[Images jointes, décrites par la vision]\n${seen}` : content },
      ],
      tools,
      executor: async (name, args) => {
        let result: string;
        if (!tools.some((t) => t.name === name)) result = `ERROR: l'outil ${name} n'est pas permis dans ce mode.`;
        else try { result = await run(name, args); } catch (e) { result = `ERROR: ${e instanceof Error ? e.message : String(e)}`; }
        turn.actions.push({ name, args, result: result.slice(0, 600) });
        return result;
      },
      usage: { workspaceId: p.workspace_id, projectId: p.project_id, feature: "cyberbuild_director", metadata: { cb_project_id: p.id, agent_id: agent.id, mode: turn.mode } },
    });
    reply = stripLongDashes(r.content.trim()) || (turn.actions.length ? "C'est lancé." : "Je n'ai rien à ajouter.");
  } catch (e) {
    reply = `Je ne peux pas répondre pour l'instant : ${e instanceof Error ? e.message : String(e)}`;
  }
  return insert<MessageRow>("cb_messages", { project_id: p.id, role: "assistant", content: reply.slice(0, 20_000), actions: turn.actions, agent_id: agent.id });
}

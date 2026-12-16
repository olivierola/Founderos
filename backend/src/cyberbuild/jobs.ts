// Les travaux de Cyberbuild : un agent de Cyberpo, une œuvre (créée ou
// reprise), une critique, puis votre décision.
//
// L'agent travaille avec les outils de l'atelier : lire et écrire une œuvre
// (chaque écriture est une version), la retoucher par remplacement exact,
// générer une image, regarder son rendu (vision) pour se corriger, lire les
// références. Puis le critique de l'équipe juge le rendu au regard de la
// demande et de la charte ; sous la note voulue, l'œuvre repart une fois à son
// agent avec les remarques. Enfin elle attend votre validation.

import { brandText, DISCIPLINES, formatGuide, ROLE_GUIDE, ROLE_LABEL, type Role } from "./disciplines.ts";
import { createArtifact, editVersion, inspectArtifact, sizeOf, writeVersion } from "./artifacts.ts";
import { assetBytes, generateAsset, imagesAvailable, ownedAssets, referencesText } from "./assets.ts";
import {
  admin, cbCfg, getArtifact, getJob, getProject, insert, jobEvent, latestVersion, updateArtifact, updateJob,
  type ArtifactRow, type AssetRow, type JobRow, type ProjectRow,
} from "./store.ts";
import { critiqueImage, type Critique } from "../suite/vision.ts";
import type { RenderIssue } from "../suite/render.ts";

// ── Le pilote automatique ──────────────────────────────────────────────────

export interface Autopilot {
  /** Le critique juge chaque œuvre produite (rendu lu par la vision). */
  critique: boolean;
  /** Sous la note minimale, l'œuvre repart à son agent avec les remarques. */
  revise_on_critique: boolean;
  min_score: number;
  /** Reprises automatiques d'un travail. */
  max_revisions: number;
  /** L'agent regarde son propre rendu avant de finir. */
  self_check: boolean;
}

export const DEFAULT_AUTOPILOT: Autopilot = { critique: true, revise_on_critique: true, min_score: 7, max_revisions: 1, self_check: true };

export function autopilotOf(p: ProjectRow): Autopilot {
  const raw = (p.settings?.autopilot ?? {}) as Partial<Autopilot>;
  return {
    critique: typeof raw.critique === "boolean" ? raw.critique : DEFAULT_AUTOPILOT.critique,
    revise_on_critique: typeof raw.revise_on_critique === "boolean" ? raw.revise_on_critique : DEFAULT_AUTOPILOT.revise_on_critique,
    min_score: Number.isFinite(Number(raw.min_score)) ? Math.max(0, Math.min(10, Number(raw.min_score))) : DEFAULT_AUTOPILOT.min_score,
    max_revisions: Number.isFinite(Number(raw.max_revisions)) ? Math.max(0, Math.min(3, Math.round(Number(raw.max_revisions)))) : DEFAULT_AUTOPILOT.max_revisions,
    self_check: typeof raw.self_check === "boolean" ? raw.self_check : DEFAULT_AUTOPILOT.self_check,
  };
}

// ── La file ────────────────────────────────────────────────────────────────

const queue: string[] = [];
const running = new Map<string, AbortController>();
const requeued = new Set<string>();
const waitNoted = new Set<string>();
let pumping = false;
let pumpAgain = false;
let stopping = false;

export const jobLoad = () => ({ running: running.size, queued: queue.length, max: cbCfg.maxAgents() });

/** L'orchestrateur suit les travaux de ses missions (import différé : il importe ce module). */
function notify(jobId: string, what: "review" | "approved" | "failed" | "rejected" | "cancelled") {
  void import("./orchestrator.ts").then((m) => m.onJobChange(jobId, what)).catch(() => {});
}

export function enqueueJob(id: string) {
  if (running.has(id)) { requeued.add(id); return; }
  if (!queue.includes(id)) queue.push(id);
  void pump();
}

/** Les dépendances d'un travail : produites (à valider ou validées) avant qu'il parte. */
async function gate(id: string): Promise<"go" | "wait" | "drop"> {
  const job = await getJob(id);
  if (job.status !== "queued") return "drop";
  if (!job.depends_on?.length) return "go";
  const { data } = await admin().from("cb_jobs").select("id, title, status").in("id", job.depends_on);
  const deps = (data ?? []) as Array<{ id: string; title: string; status: string }>;
  const dropped = deps.filter((d) => d.status === "rejected" || d.status === "cancelled");
  if (dropped.length) {
    await updateJob(job.id, { status: "draft" });
    await jobEvent(job.id, "status", `En attente : ${dropped.map((d) => `« ${d.title} »`).join(", ")} a été abandonné.`);
    return "drop";
  }
  const pending = deps.filter((d) => d.status !== "review" && d.status !== "approved");
  if (!pending.length) return "go";
  if (!waitNoted.has(job.id)) { waitNoted.add(job.id); await jobEvent(job.id, "info", `Attend : ${pending.map((d) => `« ${d.title} »`).join(", ")}`); }
  return "wait";
}

async function pump(): Promise<void> {
  if (stopping) return;
  if (pumping) { pumpAgain = true; return; }
  pumping = true;
  try {
    do {
      pumpAgain = false;
      for (const id of [...queue]) {
        if (running.size >= cbCfg.maxAgents()) break;
        const g = await gate(id).catch(() => "go" as const);
        if (g === "wait") continue;
        queue.splice(queue.indexOf(id), 1);
        waitNoted.delete(id);
        if (g === "drop") continue;
        const ctrl = new AbortController();
        running.set(id, ctrl);
        void runJob(id, ctrl.signal)
          .catch(async (e) => {
            const msg = e instanceof Error ? e.message : String(e);
            console.error("[cyberbuild] travail :", msg);
            if ((await getJob(id).catch(() => null))?.status === "cancelled") return;
            await updateJob(id, { status: "failed", error: msg.slice(0, 4000), finished_at: new Date().toISOString() }).catch(() => {});
            await jobEvent(id, "error", msg);
            notify(id, "failed");
          })
          .finally(() => {
            running.delete(id);
            if (requeued.delete(id) && !queue.includes(id)) queue.push(id);
            void pump();
          });
      }
    } while (pumpAgain);
  } finally {
    pumping = false;
  }
}

// ── L'équipe ───────────────────────────────────────────────────────────────

export interface AgentInfo { id: string | null; name: string; persona: string; role: string }

async function teamOf(projectId: string) {
  const { data } = await admin().from("cb_project_agents").select("agent_id, role").eq("project_id", projectId);
  return (data ?? []) as Array<{ agent_id: string; role: string }>;
}

export async function agentInfo(agentId: string | null, role: string): Promise<AgentInfo> {
  if (!agentId) return { id: null, name: "Agent Cyberbuild", persona: "", role };
  const { data } = await admin().from("internal_agents").select("name, persona, instructions, soul").eq("id", agentId).maybeSingle();
  const a = data as { name?: string; persona?: string | null; instructions?: string | null; soul?: string | null } | null;
  return { id: agentId, name: a?.name ?? "Agent", role, persona: [a?.soul, a?.persona, a?.instructions].filter((x) => x && x.trim()).join("\n\n").slice(0, 3000) };
}

/** L'agent d'un travail : celui désigné, sinon le rôle demandé, sinon le graphiste, le directeur, le premier. */
async function agentOf(job: JobRow): Promise<AgentInfo> {
  let id = job.agent_id;
  if (!id) {
    const team = await teamOf(job.project_id);
    id = (team.find((t) => t.role === job.role) ?? team.find((t) => t.role === "designer") ?? team.find((t) => t.role === "director") ?? team[0])?.agent_id ?? null;
    if (id) await updateJob(job.id, { agent_id: id });
  }
  return agentInfo(id, job.role);
}

/** Le critique : le rôle critique, sinon le directeur artistique. */
export async function criticOf(projectId: string): Promise<AgentInfo> {
  const team = await teamOf(projectId);
  const pick = team.find((t) => t.role === "critic") ?? team.find((t) => t.role === "director") ?? team[0];
  return agentInfo(pick?.agent_id ?? null, "critic");
}

async function openRun(p: ProjectRow, agentId: string | null, label: string, userId: string | null): Promise<string | null> {
  if (!agentId) return null;
  const { data, error } = await admin().from("internal_agent_runs").insert({
    agent_id: agentId, workspace_id: p.workspace_id, project_id: p.project_id, run_kind: "cyberbuild",
    label: `Cyberbuild · ${p.name} · ${label}`.slice(0, 200), is_ephemeral: false, status: "running", started_at: new Date().toISOString(), triggered_by: userId,
  }).select("id").maybeSingle();
  if (error) { console.warn("[cyberbuild] run Cyberpo :", error.message); return null; }
  return (data as { id: string } | null)?.id ?? null;
}

async function closeRun(runId: string | null, o: { ok: boolean; cost: number; actions: number; output?: string; error?: string | null; cancelled?: boolean }) {
  if (!runId) return;
  await admin().from("internal_agent_runs").update({
    status: o.cancelled ? "cancelled" : o.ok ? "succeeded" : "failed", finished_at: new Date().toISOString(), cost_usd: Number(o.cost.toFixed(6)),
    action_count: o.actions, final_output: o.output?.slice(0, 20_000) ?? null, error_message: o.error?.slice(0, 2000) ?? null,
  }).eq("id", runId).then(() => {}, () => {});
}

// ── Les outils de l'agent ──────────────────────────────────────────────────

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });

const JOB_TOOLS = [
  { name: "list_artifacts", description: "Les œuvres du projet (id, nom, format, taille, version, statut).", parameters: obj({}) },
  { name: "read_artifact", description: "Le contenu d'une œuvre (dernière version, ou une version donnée).", parameters: obj({ artifact_id: str(""), version: { type: "number" } }, ["artifact_id"]) },
  {
    name: "write_artifact", description: "Écrit le contenu COMPLET d'une œuvre : une nouvelle version. Sans artifact_id, écrit ton œuvre ; une autre œuvre n'est créée qu'avec un name nouveau, seulement si ta consigne en demande plusieurs.",
    parameters: obj({
      artifact_id: str("L'œuvre à écrire (par défaut : celle de ton travail)"), content: str("Le contenu complet, dans le format de l'œuvre"),
      note: str("Ce que cette version change, en une phrase"), name: str("Pour une nouvelle œuvre : son nom"),
      format: { type: "string", enum: ["svg", "html", "diagram", "scene3d", "image"] }, preset: str("Pour une nouvelle œuvre : un préset (logo, social_square, a4…)"),
    }, ["content"]),
  },
  {
    name: "edit_artifact", description: "Retouche la dernière version : remplace un passage exact (unique) par un autre. Pour changer une couleur, un texte, un élément.",
    parameters: obj({ artifact_id: str(""), old_text: str("Le passage exact à remplacer"), new_text: str("Le nouveau passage"), note: str("") }, ["old_text", "new_text"]),
  },
  {
    name: "generate_image", description: "Génère une image (photo, matière, illustration peinte, fond) avec le modèle d'images. Rend son identifiant, à citer par cyber-asset:ID.",
    parameters: obj({ prompt: str("Une consigne visuelle précise : sujet, composition, style, lumière, palette, cadrage ; sans texte dans l'image"), ratio: { type: "string", enum: ["1:1", "16:9", "9:16", "4:3"] }, name: str("") }, ["prompt"]),
  },
  { name: "look", description: "Regarde le rendu de l'œuvre (un modèle de vision le décrit et le critique) : pour vérifier et corriger avant de finir.", parameters: obj({ artifact_id: str("") }) },
  { name: "references", description: "Les images de référence et le logo du projet, décrits par la vision.", parameters: obj({}) },
];

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} caractères de plus)` : s);

interface Run { job: JobRow; project: ProjectRow; agent: AgentInfo; target: ArtifactRow | null; outputs: Array<{ artifact_id: string; version: number; created: boolean; name?: string }>; actions: number; looked: boolean; noImages?: string }

function jobExecutor(run: Run) {
  const { project } = run;
  const mine = async (id: unknown): Promise<ArtifactRow> => {
    const raw = String(id ?? run.target?.id ?? "").trim().toLowerCase();
    const a = await getArtifact(raw).catch(async () => {
      // Un identifiant mal recopié : le seul du projet qui partage ses 8 premiers caractères.
      const { data } = await admin().from("cb_artifacts").select("id").eq("project_id", project.id);
      const near = raw.length >= 8 ? ((data ?? []) as Array<{ id: string }>).filter((r) => r.id.startsWith(raw.slice(0, 8))) : [];
      if (near.length !== 1) throw new Error(`œuvre introuvable (${raw.slice(0, 40) || "aucun identifiant"}) : vérifie avec list_artifacts`);
      return getArtifact(near[0]!.id);
    });
    if (a.project_id !== project.id) throw new Error("cette œuvre n'est pas de ce projet");
    return a;
  };
  const record = (artifactId: string, version: number, created = false, name?: string) => {
    const prev = run.outputs.find((o) => o.artifact_id === artifactId);
    if (prev) prev.version = version; else run.outputs.push({ artifact_id: artifactId, version, created, ...(name ? { name } : {}) });
  };
  const dispatch = async (name: string, args: Record<string, unknown>): Promise<string> => {
    switch (name) {
      case "list_artifacts": {
        const { data } = await admin().from("cb_artifacts").select("id, name, format, width, height, unit, preset, version, status").eq("project_id", project.id).neq("status", "archived").order("position");
        return JSON.stringify(data ?? []);
      }
      case "read_artifact": {
        const a = await mine(args.artifact_id);
        const v = await latestVersion(a.id, Number(args.version) || undefined);
        if (!v) return `L'œuvre « ${a.name} » est vide (aucune version) : écris-la avec write_artifact.`;
        const s = sizeOf(a);
        return `« ${a.name} » (${a.format}, ${s.width}×${s.height} ${s.unit}), version ${v.version}${v.note ? ` : ${v.note}` : ""}\n\n${clip(v.content, 90_000)}`;
      }
      case "write_artifact": {
        // Une scène 3D arrive souvent en objet JSON plutôt qu'en texte : on l'écrit.
        if (args.content && typeof args.content === "object") args.content = JSON.stringify(args.content, null, 2);
        // Un contenu vide : la sortie du modèle a presque toujours été coupée en route.
        if (!String(args.content ?? "").trim()) return "ERROR: le contenu est arrivé vide, ta sortie a sans doute été coupée (trop longue). Réécris une version plus compacte, moins de 12 000 caractères (defs et use pour les motifs répétés, pas de commentaires, coordonnées arrondies), puis enrichis-la par edit_artifact.";
        let a: ArtifactRow;
        let created = false;
        const name = String(args.name ?? "").trim();
        const written = run.target ? run.outputs.some((o) => o.artifact_id === run.target!.id) : false;
        const same = name ? run.outputs.find((o) => o.created && o.name === name) : undefined;
        if (args.artifact_id) a = await mine(args.artifact_id);
        else if (run.target && (!name || !written || name === run.target.name)) a = await mine(run.target.id);
        else if (same) a = await mine(same.artifact_id);
        else {
          const source = run.job.prompt.match(/\[source:([0-9a-f-]{36})\]/i)?.[1] ?? null;
          a = await createArtifact(project, { name: String(args.name ?? run.job.title), format: args.format as string | undefined, preset: args.preset as string | undefined, parentId: source, userId: run.job.created_by });
          created = true;
          run.target ??= a;
        }
        const { version, warnings } = await writeVersion(a.id, String(args.content ?? ""), { note: String(args.note ?? "") || null, jobId: run.job.id, agentId: run.agent.id });
        record(a.id, version.version, created, a.name);
        await jobEvent(run.job.id, "tool", `${created ? "Crée" : "Écrit"} « ${a.name} » (version ${version.version})`, { artifact_id: a.id, version: version.version });
        return JSON.stringify({ artifact_id: a.id, version: version.version, warnings });
      }
      case "edit_artifact": {
        const a = await mine(args.artifact_id);
        const { version, warnings } = await editVersion(a.id, String(args.old_text ?? ""), String(args.new_text ?? ""), { note: String(args.note ?? "") || null, jobId: run.job.id, agentId: run.agent.id });
        record(a.id, version.version);
        await jobEvent(run.job.id, "tool", `Retouche « ${a.name} » (version ${version.version})${args.note ? ` : ${String(args.note).slice(0, 120)}` : ""}`, { artifact_id: a.id, version: version.version });
        return JSON.stringify({ artifact_id: a.id, version: version.version, warnings });
      }
      case "generate_image": {
        await jobEvent(run.job.id, "tool", `Génère une image : ${String(args.prompt ?? "").slice(0, 160)}`);
        const img = await generateAsset({ workspaceId: project.workspace_id, projectId: project.id, userId: run.job.created_by, prompt: String(args.prompt ?? ""), ratio: String(args.ratio ?? "1:1"), name: String(args.name ?? "") });
        return JSON.stringify({ asset_id: img.id, ref: `cyber-asset:${img.id}`, width: img.width, height: img.height, model: img.model });
      }
      case "look": {
        const a = await mine(args.artifact_id);
        run.looked = true;
        await jobEvent(run.job.id, "tool", `Regarde le rendu de « ${a.name} »`);
        const c = await critiqueArtifact(project, a, `${run.job.title}\n${run.job.prompt}`);
        if (!c) return "ERROR: le rendu n'est pas possible ici (navigateur absent, ou format rendu dans le Studio seulement). Relis ton contenu à la place.";
        return JSON.stringify({ note: c.score, verdict: c.verdict, summary: c.summary, remarques: c.comments });
      }
      case "references": return (await referencesText(project.id)) || "Aucune référence pour ce projet.";
      default: return `ERROR: outil inconnu ${name}`;
    }
  };
  // Un outil qui échoue : l'agent reçoit l'erreur, le fil du travail la montre.
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    run.actions++;
    try {
      return await dispatch(name, args);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await jobEvent(run.job.id, "error", `${name} : ${msg.slice(0, 400)}`);
      return `ERROR: ${msg}`;
    }
  };
}

function systemPrompt(run: Run): string {
  const { project, agent, target, job } = run;
  const d = DISCIPLINES[project.discipline] ?? DISCIPLINES.mixed;
  const size = target ? sizeOf(target) : null;
  return [
    `Tu es ${agent.name}, un agent de la suite Cyber, et tu travailles dans Cyberbuild, l'atelier de création, sur le projet « ${project.name} » (${d.label})${project.description ? ` : ${project.description}` : ""}.`,
    ROLE_GUIDE[(job.role as Role)] ?? ROLE_GUIDE.designer,
    agent.persona ? `Ta personnalité et tes consignes dans Cyberpo :\n${agent.persona}` : "",
    brandText(project.brand) ? `La charte du projet (à respecter) :\n${brandText(project.brand)}` : "",
    target && size ? `Ton œuvre : « ${target.name} » (id ${target.id}), format ${target.format}, ${size.width}×${size.height} ${size.unit}${target.preset ? ` (préset ${target.preset})` : ""}${target.version ? `, version actuelle ${target.version}` : ", encore vide"}.\n${formatGuide(target.format, size, target.discipline)}` : "Ta consigne dit quelles œuvres créer : write_artifact sans artifact_id, avec name, format et preset.",
    [
      "Ta méthode :",
      "1. Si l'œuvre a déjà une version, relis-la (read_artifact) : tu la reprends, tu ne repars pas de zéro sans raison.",
      "2. Écris l'œuvre complète avec write_artifact ; pour une retouche localisée, edit_artifact.",
      "3. Regarde le rendu avec look et corrige ce qui ne va pas (débordements, textes coupés, contrastes, alignements), une ou deux fois au plus.",
      "4. Termine par un résumé court en français : ce que tu as fait, tes choix, ce qui reste à décider.",
      "Tu ne crées pas d'œuvres que ta consigne ne demande pas. Pas de tirets longs.",
    ].join("\n"),
    run.noImages ? `La génération d'images est indisponible (${run.noImages}) : tout se fait en vectoriel (SVG, HTML), illustrations comprises.` : "",
  ].filter(Boolean).join("\n\n");
}

// ── Un travail ─────────────────────────────────────────────────────────────

export async function runJob(id: string, signal: AbortSignal) {
  const job = await getJob(id);
  if (job.status !== "queued") return;
  const project = await getProject(job.project_id);
  await updateJob(job.id, { status: "running", started_at: new Date().toISOString(), error: null, finished_at: null });
  const agent = await agentOf(job);
  const target = job.artifact_id ? await getArtifact(job.artifact_id).catch(() => null) : null;
  await jobEvent(job.id, "status", `${agent.name} commence (${ROLE_LABEL[job.role as Role] ?? job.role})${job.attempts ? `, reprise ${job.attempts}` : ""}`);
  const runId = await openRun(project, agent.id, job.title, job.created_by);
  if (runId) await updateJob(job.id, { run_id: runId });
  const run: Run = { job, project, agent, target, outputs: [], actions: 0, looked: false };

  const shared = await import("./orchestrator.ts").then((m) => m.jobContext(job)).catch(() => "");
  const refs = job.asset_ids?.length ? await referencesText(project.id, job.asset_ids) : "";
  const message = [
    `Travail : ${job.title}`,
    job.prompt.replace(/\[source:[0-9a-f-]{36}\]/gi, "").trim(),
    shared,
    refs ? `## Les images jointes à la demande (décrites par la vision)\n${refs}` : "",
    job.review_note ? `## Remarques à traiter (reprise)\n${job.review_note}` : "",
    job.summary && job.attempts ? `## Ton résumé précédent\n${job.summary}` : "",
  ].filter(Boolean).join("\n\n");

  const images = await imagesAvailable();
  if (!images.ok) run.noImages = images.reason ?? "aucun fournisseur";
  // Une image à générer sans générateur : l'œuvre devient une illustration vectorielle.
  if (!images.ok && run.target?.format === "image" && !run.target.version) {
    await updateArtifact(run.target.id, { format: "svg", preset: "illustration", width: 2048, height: 2048, unit: "px" });
    run.target = await getArtifact(run.target.id);
    await jobEvent(job.id, "info", "Génération d'images indisponible : l'œuvre devient une illustration vectorielle (SVG).");
  }
  const tools = JOB_TOOLS.filter((t) => (t.name !== "look" || autopilotOf(project).self_check) && (t.name !== "generate_image" || images.ok));
  const textual = target?.format === "image";
  let content = "";
  let failure: string | null = null;
  let cost = 0;
  let model: string | null = null;
  try {
    const { ephemeral } = await import("../harness/ephemeral.ts");
    const r = await ephemeral({
      family: "cyberbuild-job",
      tier: "heavy",
      need: textual ? null : "code",
      maxSteps: 26,
      timeoutMs: Number(process.env.CYBERBUILD_JOB_TIMEOUT_MS) || 12 * 60_000,
      signal,
      system: systemPrompt(run),
      messages: [{ role: "user", content: message }],
      tools,
      executor: jobExecutor(run),
      onNotice: (n) => { void jobEvent(job.id, "info", n); },
      usage: { workspaceId: project.workspace_id, projectId: project.project_id, feature: "cyberbuild_job", metadata: { cb_project_id: project.id, job_id: job.id, agent_id: agent.id, run_id: runId } },
    });
    content = r.content.trim();
    cost = r.costUsd;
    model = r.model;
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const cancelled = signal.aborted || (await getJob(job.id)).status === "cancelled";
  await closeRun(runId, { ok: !failure && !!run.outputs.length, cost, actions: run.actions, output: content, error: failure, cancelled });
  if (cancelled) { await jobEvent(job.id, "status", "Travail annulé"); return; }
  if (content) await jobEvent(job.id, "text", content);
  const outputs = run.outputs;
  await updateJob(job.id, {
    summary: content.slice(0, 8000) || null, outputs, model, cost_usd: Number((Number(job.cost_usd || 0) + cost).toFixed(6)),
    ...(run.target && !job.artifact_id ? { artifact_id: run.target.id } : {}),
  });
  if (!outputs.length) throw new Error(failure ?? "l'agent n'a produit aucune œuvre");
  if (failure) await jobEvent(job.id, "error", `L'agent s'est arrêté avant la fin : ${failure}`);
  for (const o of outputs) await updateArtifact(o.artifact_id, { status: "review" });
  await afterJob(job.id);
}

/** Le rendu d'une œuvre en image : par le navigateur du serveur, sinon la capture envoyée par le Studio. */
export async function artifactImage(project: ProjectRow, a: ArtifactRow, version?: number): Promise<{ bytes: Buffer; mime: string; issues?: RenderIssue[] } | null> {
  const shot = await inspectArtifact(project, a, { version }).catch(() => null);
  if (shot) return { bytes: shot.png, mime: "image/png", issues: shot.issues };
  const v = version ?? a.version;
  const { data } = await admin().from("cb_assets").select("*").eq("project_id", project.id).eq("kind", "snapshot").eq("name", `snapshot-${a.id}-v${v}`).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const snap = data as AssetRow;
  return { bytes: await assetBytes(snap), mime: snap.mime };
}

/** La critique d'une œuvre par la vision : au regard de la demande, de la charte et des références. */
export async function critiqueArtifact(project: ProjectRow, a: ArtifactRow, brief: string): Promise<Critique | null> {
  const img = await artifactImage(project, a);
  if (!img) return null;
  const { data: refs } = await admin().from("cb_assets").select("*").eq("project_id", project.id).in("kind", ["reference", "logo"]).order("created_at").limit(2);
  const references = await Promise.all(((refs ?? []) as AssetRow[]).map(async (r) => ({ bytes: await assetBytes(r), mime: r.mime, label: r.name })).map((p) => p.catch(() => null)));
  const issues = img.issues ?? [];
  const c = await critiqueImage(img, [project.description ? `Projet : ${project.description}` : "", brief].filter(Boolean).join("\n\n"), {
    brand: brandText(project.brand), references: references.filter((r): r is NonNullable<typeof r> => !!r), issues: issues.map((i) => i.text),
    usage: { workspaceId: project.workspace_id, projectId: project.project_id, feature: "cyberbuild_critique", metadata: { cb_project_id: project.id, artifact_id: a.id } },
  }).catch((e) => {
    // La vision en panne : les défauts mesurés suffisent à une critique.
    if (!issues.length) throw e;
    return { score: 5, verdict: "changes" as const, summary: "La vision n'a pas répondu : seuls les défauts mesurés au rendu sont signalés.", comments: [] };
  });
  // Les défauts mesurés comptent toujours, même si la vision les a manqués.
  if (!issues.length) return c;
  const FIX: Record<RenderIssue["kind"], string> = {
    overflow: "Ramène-le dans le cadre (taille, retour à la ligne ou position).",
    contrast: "Change la couleur du texte ou de son fond, ou ajoute un aplat derrière.",
    size: "Grossis-le, ou retire-le s'il n'est pas utile.",
    image: "Vérifie la référence de l'image.",
    error: "Corrige le contenu pour qu'il se construise.",
  };
  const measured = issues.slice(0, 6).map((i) => ({ severity: i.level, comment: `Mesuré au rendu : ${i.text}. ${FIX[i.kind]}` }));
  const blocking = issues.some((i) => i.level === "major");
  return { ...c, ...(blocking ? { score: Math.min(c.score, 6), verdict: "changes" as const } : {}), comments: [...measured, ...c.comments].slice(0, 12) };
}

// Une panne passagère (réseau au sortir d'une veille, fournisseur en 5xx) : une seconde tentative, vingt secondes après.
const TRANSIENT = /fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|socket|vision 5\d\d|n'a pas répondu en/i;
async function critiqueOnce(project: ProjectRow, a: ArtifactRow, brief: string): Promise<Critique | null> {
  try {
    return await critiqueArtifact(project, a, brief);
  } catch (e) {
    if (!TRANSIENT.test(e instanceof Error ? e.message : String(e))) throw e;
    await new Promise((r) => setTimeout(r, 20_000));
    return critiqueArtifact(project, a, brief);
  }
}

/** Après le travail : la critique, une reprise si la note est trop basse, puis votre revue. */
async function afterJob(jobId: string) {
  const job = await getJob(jobId);
  const project = await getProject(job.project_id);
  const pilot = autopilotOf(project);
  if (pilot.critique && job.outputs.length) {
    const critic = await criticOf(project.id);
    await jobEvent(job.id, "status", `Critique par ${critic.name}`);
    let worst: (Critique & { artifact_id: string }) | null = null;
    let noRender = false;
    for (const o of job.outputs.slice(0, 3)) {
      const a = await getArtifact(o.artifact_id).catch(() => null);
      if (!a) continue;
      const c = await critiqueOnce(project, a, `${job.title}\n${job.prompt}`)
        .then((r) => { if (!r) noRender = true; return r; })
        .catch((e) => { void jobEvent(job.id, "info", `Critique indisponible : ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`); return null; });
      if (c && (!worst || c.score < worst.score)) worst = { ...c, artifact_id: a.id };
    }
    if (worst) {
      const critique = { ...worst, agent_name: critic.name, at: new Date().toISOString() };
      await updateJob(job.id, { critique });
      const blocking = worst.comments.filter((c) => c.severity !== "minor").length;
      await jobEvent(job.id, "review", `${critic.name} : ${worst.score}/10${blocking ? `, ${blocking} remarque(s) à traiter` : ""}. ${worst.summary}`, { score: worst.score, verdict: worst.verdict });
      if (pilot.revise_on_critique && (worst.score < pilot.min_score || worst.verdict === "changes") && job.attempts < pilot.max_revisions) {
        const note = [`La critique donne ${worst.score}/10 : ${worst.summary}`, ...worst.comments.map((c) => `- [${c.severity}] ${c.comment}`)].join("\n");
        await updateJob(job.id, { status: "queued", review_note: note, attempts: job.attempts + 1 });
        await jobEvent(job.id, "status", `Reprise automatique après la critique (${job.attempts + 1}/${pilot.max_revisions})`);
        enqueueJob(job.id);
        return;
      }
    } else if (noRender) {
      await jobEvent(job.id, "info", "Critique impossible : le rendu n'est pas disponible ici (ouvrez l'œuvre dans le Studio pour en donner une capture).");
    }
  }
  await updateJob(job.id, { status: "review", finished_at: new Date().toISOString() });
  await jobEvent(job.id, "status", "Prête pour votre revue");
  notify(job.id, "review");
}

// ── Les décisions humaines ─────────────────────────────────────────────────

export async function createJob(project: ProjectRow, input: {
  title: string; prompt: string; role?: string; artifactId?: string | null; name?: string; format?: string; preset?: string;
  assetIds?: string[]; dependsOn?: string[]; start?: boolean; agentId?: string | null; missionId?: string | null; stepKey?: string | null; userId: string | null;
}): Promise<JobRow> {
  const title = input.title.trim().slice(0, 200);
  const prompt = input.prompt.trim().slice(0, 8000);
  if (!title || !prompt) throw new Error("un titre et des consignes sont requis");
  let artifactId = input.artifactId ?? null;
  if (artifactId) {
    const a = await getArtifact(artifactId);
    if (a.project_id !== project.id) throw new Error("cette œuvre n'est pas de ce projet");
  } else if (input.format || input.preset) {
    // L'œuvre naît avec le travail : elle apparaît tout de suite sur le plan de travail.
    const source = prompt.match(/\[source:([0-9a-f-]{36})\]/i)?.[1] ?? null;
    let { format, preset } = input;
    if ((format === "image" || preset === "photo") && !(await imagesAvailable()).ok) { format = "svg"; preset = "illustration"; }
    artifactId = (await createArtifact(project, { name: input.name || title, format, preset, parentId: source, userId: input.userId })).id;
  }
  const role = ["designer", "illustrator", "drafter", "marketer", "copywriter", "modeler"].includes(String(input.role)) ? input.role! : "designer";
  const job = await insert<JobRow>("cb_jobs", {
    project_id: project.id, mission_id: input.missionId ?? null, step_key: input.stepKey ?? null, title, prompt, role, agent_id: input.agentId ?? null,
    artifact_id: artifactId, status: input.start === false ? "draft" : "queued", depends_on: input.dependsOn ?? [], asset_ids: input.assetIds ?? [], created_by: input.userId,
  });
  if (job.status === "queued") enqueueJob(job.id);
  return job;
}

export async function startJob(id: string) {
  const job = await getJob(id);
  if (!["draft", "failed", "cancelled"].includes(job.status)) throw new Error("ce travail est déjà lancé");
  await updateJob(job.id, { status: "queued", attempts: 0, error: null });
  enqueueJob(job.id);
}

export async function cancelJob(id: string) {
  const job = await getJob(id);
  if (["approved", "rejected", "cancelled"].includes(job.status)) return;
  const i = queue.indexOf(id);
  if (i >= 0) queue.splice(i, 1);
  await updateJob(job.id, { status: "cancelled", finished_at: new Date().toISOString() });
  await jobEvent(job.id, "status", "Travail annulé");
  running.get(id)?.abort();
  notify(job.id, "cancelled");
  void pump();
}

export async function approveJob(id: string, userId: string) {
  const job = await getJob(id);
  if (job.status !== "review") throw new Error("seul un travail en revue se valide");
  await updateJob(job.id, { status: "approved" });
  for (const o of job.outputs) await updateArtifact(o.artifact_id, { status: "approved" }).catch(() => {});
  await jobEvent(job.id, "status", "Validé");
  void userId;
  notify(job.id, "approved");
  void pump();
}

export async function rejectJob(id: string, note?: string) {
  const job = await getJob(id);
  if (!["review", "failed"].includes(job.status)) throw new Error("seul un travail en revue ou en échec se rejette");
  await updateJob(job.id, { status: "rejected", review_note: note ?? null });
  // Les œuvres nées de ce travail sont rangées ; les versions restent dans l'historique.
  for (const o of job.outputs.filter((x) => (x as { created?: boolean }).created)) await updateArtifact(o.artifact_id, { status: "archived" }).catch(() => {});
  await jobEvent(job.id, "status", `Rejeté${note ? ` : ${note}` : ""}`);
  notify(job.id, "rejected");
}

/** Renvoie le travail à son agent avec des remarques (décision humaine : ne compte pas dans les reprises). */
export async function reviseJob(id: string, note: string) {
  const job = await getJob(id);
  if (!["review", "failed", "approved"].includes(job.status)) throw new Error("seul un travail terminé se reprend");
  await updateJob(job.id, { status: "queued", review_note: note.slice(0, 6000), error: null });
  await jobEvent(job.id, "status", `Reprise demandée : ${note.slice(0, 300)}`);
  enqueueJob(job.id);
}

/** Une critique à la demande (après une retouche à la main, par exemple). */
export async function critiqueJobNow(id: string) {
  const job = await getJob(id);
  const project = await getProject(job.project_id);
  const target = job.outputs[0]?.artifact_id ?? job.artifact_id;
  if (!target) throw new Error("ce travail n'a pas d'œuvre");
  const a = await getArtifact(target);
  const c = await critiqueArtifact(project, a, `${job.title}\n${job.prompt}`);
  if (!c) throw new Error("rendu indisponible : ouvrez l'œuvre dans le Studio pour en donner une capture");
  const critic = await criticOf(project.id);
  const critique = { ...c, artifact_id: a.id, agent_name: critic.name, at: new Date().toISOString() };
  await updateJob(job.id, { critique });
  await jobEvent(job.id, "review", `${critic.name} : ${c.score}/10. ${c.summary}`, { score: c.score, verdict: c.verdict });
  return critique;
}

/** Au démarrage : les travaux coupés repartent. */
export async function recoverJobs() {
  const { data: stale } = await admin().from("cb_jobs").select("id").eq("status", "running");
  const orphans = ((stale ?? []) as Array<{ id: string }>).map((t) => t.id).filter((id) => !running.has(id));
  if (orphans.length) await admin().from("cb_jobs").update({ status: "queued" }).in("id", orphans);
  const { data } = await admin().from("cb_jobs").select("id").eq("status", "queued").order("created_at");
  for (const j of (data ?? []) as Array<{ id: string }>) if (!running.has(j.id)) enqueueJob(j.id);
}

/** À l'arrêt du backend : plus rien ne part, ce qui tournait reste « en cours » et repartira au démarrage. */
export function stopJobs() {
  stopping = true;
  queue.length = 0;
  for (const ctrl of running.values()) ctrl.abort();
}

/** Les images d'une liste, de l'espace de travail du projet. */
export const projectAssets = (p: ProjectRow, ids: unknown) => ownedAssets(p.workspace_id, ids);

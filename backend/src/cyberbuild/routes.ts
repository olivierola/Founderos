// /cyberbuild/v1 : l'API de Cyberbuild (JWT de la personne, appartenance à
// l'espace de travail vérifiée à chaque requête).
//
//   GET    /catalog                               disciplines, présets, rôles
//   GET    /status                                moteur, rendu, images, file des agents
//   GET    /agents?workspace_id=                  les agents de Cyberpo affectables
//   GET    /inbox?workspace_id=                   les œuvres qui attendent une validation
//   GET    /projects?workspace_id=   POST /projects   (brief, brief_assets : envoyés au directeur)
//   GET|PATCH|DELETE /projects/:id   PUT /projects/:id/team   PUT /projects/:id/brand   GET|PUT /projects/:id/autopilot
//   GET    /projects/:id/artifacts   POST         (création à la main, import d'un SVG)
//   GET|PATCH|DELETE /artifacts/:id   GET /artifacts/:id/versions/:n
//   POST   /artifacts/:id/versions {content, note}   POST /artifacts/:id/restore {version}
//   GET    /artifacts/:id/export?format=png|pdf&version=&scale=   (rendu du serveur)
//   POST   /artifacts/:id/snapshot {version, data}    (capture faite par le Studio : 3D)
//   GET|POST /artifacts/:id/comments   PATCH|DELETE /comments/:id   POST /artifacts/:id/comments/send
//   GET    /projects/:id/jobs   POST   GET /jobs/:id?after=   POST /jobs/:id/{start|cancel|approve|reject|revise|critique}
//   GET    /projects/:id/missions   POST /missions/:id/cancel
//   GET|POST /projects/:id/chat {text, mode, asset_ids}
//   POST   /assets {workspace_id, project_id?, name, data, kind?}   GET /projects/:id/assets
//   GET|PATCH|DELETE /assets/:id   POST /assets/:id/analyze   POST /projects/:id/generate {prompt, ratio, name}
//   GET    /files/:id?k=                          un fichier (lien signé, sans session)

import express, { Router, type NextFunction, type Request, type Response } from "express";
import { harnessRuntime } from "../harness/runtime.ts";
import { userFromToken } from "../meeting/access.ts";
import { verifyFile } from "../suite/media.ts";
import { renderState } from "../suite/render.ts";
import { createArtifact, inspectArtifact, renderArtifact, writeVersion } from "./artifacts.ts";
import { analyzeAsset, assetBytes, deleteAsset, generateAsset, imagesAvailable, publicAsset, saveAsset } from "./assets.ts";
import { lead, listMessages, liveTurn, startChat, type ChatMode } from "./assistant.ts";
import { DISCIPLINES, PRESETS, ROLE_LABEL, ROLES, WORK_ROLES } from "./disciplines.ts";
import { approveJob, autopilotOf, cancelJob, createJob, critiqueJobNow, jobLoad, rejectJob, reviseJob, startJob, type Autopilot } from "./jobs.ts";
import { cancelMission, declineArtifact, getMission, listMissions } from "./orchestrator.ts";
import { createProject, deleteProject, setTeam } from "./projects.ts";
import {
  admin, getArtifact, getAssetRow, getJob, getProject, insert, latestVersion, NotFound, updateArtifact, updateProject,
  type ArtifactRow, type AssetRow, type Brand, type JobRow, type ProjectRow,
} from "./store.ts";

class HttpError extends Error { constructor(readonly status: number, msg: string) { super(msg); } }

const uuid = (v: unknown, name = "identifiant"): string => {
  const s = String(v ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${name} invalide`);
  return s;
};

async function auth(req: Request, res: Response, next: NextFunction) {
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const user = await userFromToken(admin(), token);
  if (!user) return res.status(401).json({ error: "session invalide" });
  res.locals.user = user;
  next();
}
const me = (res: Response) => (res.locals.user as { id: string }).id;

async function requireWorkspace(res: Response, workspaceId: unknown): Promise<string> {
  const ws = uuid(workspaceId, "workspace_id");
  const { data } = await admin().from("workspace_members").select("user_id").eq("workspace_id", ws).eq("user_id", me(res)).maybeSingle();
  if (!data) throw new HttpError(403, "vous n'êtes pas membre de cet espace de travail");
  return ws;
}
async function requireProject(res: Response, id: unknown): Promise<ProjectRow> {
  const p = await getProject(uuid(id, "projet"));
  await requireWorkspace(res, p.workspace_id);
  return p;
}
async function requireArtifact(res: Response, id: unknown): Promise<{ a: ArtifactRow; p: ProjectRow }> {
  const a = await getArtifact(uuid(id, "œuvre"));
  return { a, p: await requireProject(res, a.project_id) };
}
async function requireJob(res: Response, id: unknown): Promise<JobRow> {
  const j = await getJob(uuid(id, "travail"));
  await requireProject(res, j.project_id);
  return j;
}
async function requireAsset(res: Response, id: unknown): Promise<AssetRow> {
  const a = await getAssetRow(uuid(id, "image"));
  await requireWorkspace(res, a.workspace_id);
  return a;
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: Handler) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : e instanceof NotFound ? 404 : 400;
    const msg = e instanceof Error ? e.message : String(e);
    if (!(e instanceof HttpError || e instanceof NotFound)) console.warn("[cyberbuild] requête :", msg);
    if (!res.headersSent) res.status(status).json({ error: msg });
  }
};

/** Une œuvre et, si elle n'est pas trop lourde, le contenu de sa dernière version (vignettes vivantes). */
async function withContent(list: ArtifactRow[], max = 400_000) {
  if (!list.length) return [];
  const { data } = await admin().from("cb_versions").select("artifact_id, version, content").in("artifact_id", list.map((a) => a.id));
  const rows = (data ?? []) as Array<{ artifact_id: string; version: number; content: string }>;
  return list.map((a) => {
    const v = rows.filter((r) => r.artifact_id === a.id).sort((x, y) => y.version - x.version)[0];
    return { ...a, content: v && v.content.length <= max ? v.content : null };
  });
}

/** Les liens des images citées par des contenus (cyber-asset:ID → URL signée). */
async function assetMap(workspaceId: string, contents: Array<string | null | undefined>) {
  const ids = [...new Set(contents.flatMap((c) => [...String(c ?? "").matchAll(/cyber-asset:([0-9a-f-]{36})/gi)].map((m) => m[1]!.toLowerCase())))];
  if (!ids.length) return {};
  const { data } = await admin().from("cb_assets").select("*").in("id", ids).eq("workspace_id", workspaceId);
  return Object.fromEntries(((data ?? []) as AssetRow[]).map((a) => [a.id, publicAsset(a).url]));
}

export function cyberbuildRouter(): Router {
  const r = Router();
  const small = express.json({ limit: "4mb" });
  const large = express.json({ limit: "20mb" });
  r.use((req, res, next) => (req.method === "POST" && (req.path === "/assets" || /\/snapshot$|\/versions$|\/check$/.test(req.path)) ? large : small)(req, res, next));

  r.get("/files/:id", async (req, res) => {
    try {
      const id = uuid(req.params.id);
      if (!verifyFile("cb", id, req.query.k)) return res.status(403).json({ error: "lien invalide" });
      const a = await getAssetRow(id);
      res.setHeader("content-type", a.mime);
      res.setHeader("cache-control", "private, max-age=86400");
      res.setHeader("x-content-type-options", "nosniff");
      if (a.mime === "image/svg+xml") res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
      res.end(await assetBytes(a));
    } catch { if (!res.headersSent) res.status(404).json({ error: "image introuvable" }); }
  });

  r.use(auth);

  r.get("/catalog", h(async () => ({ disciplines: DISCIPLINES, presets: PRESETS, roles: ROLES, work_roles: WORK_ROLES, role_labels: ROLE_LABEL })));
  r.get("/status", h(async () => {
    const images = await imagesAvailable();
    return { harness: !!harnessRuntime(), render: renderState(), images: images.ok, images_reason: images.reason, agents: jobLoad() };
  }));

  r.get("/agents", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data } = await admin().from("internal_agents").select("id, name, description, avatar_emoji, avatar_url, accent_color").eq("workspace_id", ws).eq("is_archived", false).order("name");
    return { agents: data ?? [] };
  }));

  r.get("/inbox", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data: projects } = await admin().from("cb_projects").select("id, name").eq("workspace_id", ws).neq("status", "archived");
    const list = (projects ?? []) as Array<{ id: string; name: string }>;
    if (!list.length) return { jobs: [] };
    const { data } = await admin().from("cb_jobs").select("id, project_id, title, role, artifact_id, critique, finished_at").in("project_id", list.map((p) => p.id)).eq("status", "review").order("finished_at", { ascending: false }).limit(60);
    return { jobs: ((data ?? []) as Array<{ project_id: string }>).map((j) => ({ ...j, project_name: list.find((p) => p.id === j.project_id)?.name ?? "" })) };
  }));

  // ── Projets ──
  r.get("/projects", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data } = await admin().from("cb_projects").select("*").eq("workspace_id", ws).neq("status", "archived").order("updated_at", { ascending: false });
    const projects = (data ?? []) as ProjectRow[];
    if (!projects.length) return { projects: [] };
    const ids = projects.map((p) => p.id);
    const [{ data: arts }, { data: jobs }] = await Promise.all([
      admin().from("cb_artifacts").select("*").in("project_id", ids).neq("status", "archived").gt("version", 0).order("updated_at", { ascending: false }),
      admin().from("cb_jobs").select("project_id, status").in("project_id", ids),
    ]);
    const artifacts = (arts ?? []) as ArtifactRow[];
    const covers = await withContent(projects.map((p) => artifacts.find((a) => a.project_id === p.id && a.status === "approved") ?? artifacts.find((a) => a.project_id === p.id)).filter((a): a is ArtifactRow => !!a), 250_000);
    const urls = await assetMap(ws, covers.map((c) => c.content));
    return {
      projects: projects.map((p) => ({
        ...p,
        cover: covers.find((c) => c.project_id === p.id) ?? null,
        artifacts: artifacts.filter((a) => a.project_id === p.id).length,
        jobs: ((jobs ?? []) as Array<{ project_id: string; status: string }>).filter((j) => j.project_id === p.id).reduce<Record<string, number>>((acc, j) => { acc[j.status] = (acc[j.status] ?? 0) + 1; return acc; }, {}),
      })),
      assets: urls,
    };
  }));

  r.post("/projects", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.body?.workspace_id);
    const agents = Array.isArray(req.body?.agents) ? req.body.agents as Array<{ agent_id: string; role: string }> : [];
    for (const a of agents) {
      const { data } = await admin().from("internal_agents").select("workspace_id").eq("id", uuid(a.agent_id, "agent")).maybeSingle();
      if ((data as { workspace_id?: string } | null)?.workspace_id !== ws) throw new HttpError(403, "agent d'un autre espace de travail");
    }
    return {
      project: await createProject({
        workspaceId: ws, projectId: req.body?.project_id ?? null, name: String(req.body?.name ?? ""), description: req.body?.description,
        discipline: req.body?.discipline, userId: me(res), agents, brief: typeof req.body?.brief === "string" ? req.body.brief : undefined,
        briefMode: req.body?.brief_mode === "plan" ? "plan" : "build", briefAssets: Array.isArray(req.body?.brief_assets) ? req.body.brief_assets : [],
      }),
    };
  }));

  r.get("/projects/:id", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const { data: team } = await admin().from("cb_project_agents").select("agent_id, role, agent:internal_agents(id, name, avatar_emoji, avatar_url, accent_color, description)").eq("project_id", p.id);
    const logo = p.brand?.logo_asset_id ? await getAssetRow(p.brand.logo_asset_id).then(publicAsset).catch(() => null) : null;
    return { project: p, team: team ?? [], logo, autopilot: autopilotOf(p) };
  }));
  r.patch("/projects/:id", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const patch: Partial<ProjectRow> = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 80);
    if (typeof req.body?.description === "string") patch.description = req.body.description.slice(0, 2000);
    if (typeof req.body?.discipline === "string" && req.body.discipline in DISCIPLINES) patch.discipline = req.body.discipline;
    await updateProject(p.id, patch);
    return { project: await getProject(p.id) };
  }));
  r.delete("/projects/:id", h(async (req, res) => { await deleteProject((await requireProject(res, req.params.id)).id); }));
  r.put("/projects/:id/team", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const agents = Array.isArray(req.body?.agents) ? req.body.agents as Array<{ agent_id: string; role: string }> : [];
    for (const a of agents) {
      const { data } = await admin().from("internal_agents").select("workspace_id").eq("id", uuid(a.agent_id, "agent")).maybeSingle();
      if ((data as { workspace_id?: string } | null)?.workspace_id !== p.workspace_id) throw new HttpError(403, "agent d'un autre espace de travail");
    }
    await setTeam(p.id, agents);
  }));
  r.put("/projects/:id/brand", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const b = (req.body ?? {}) as Brand;
    const brand: Brand = {
      colors: (Array.isArray(b.colors) ? b.colors : []).filter((c) => /^#[0-9a-f]{3,8}$/i.test(String(c?.hex ?? ""))).map((c) => ({ name: String(c.name ?? "").slice(0, 40), hex: String(c.hex) })).slice(0, 12),
      fonts: { heading: b.fonts?.heading ? String(b.fonts.heading).slice(0, 60) : undefined, body: b.fonts?.body ? String(b.fonts.body).slice(0, 60) : undefined },
      logo_asset_id: b.logo_asset_id ? uuid(b.logo_asset_id, "logo") : null,
      tone: typeof b.tone === "string" ? b.tone.slice(0, 400) : undefined, rules: typeof b.rules === "string" ? b.rules.slice(0, 1500) : undefined,
    };
    if (brand.logo_asset_id) await admin().from("cb_assets").update({ kind: "logo", project_id: p.id }).eq("id", brand.logo_asset_id).eq("workspace_id", p.workspace_id);
    await updateProject(p.id, { brand });
    return { project: await getProject(p.id) };
  }));
  r.get("/projects/:id/autopilot", h(async (req, res) => ({ autopilot: autopilotOf(await requireProject(res, req.params.id)) })));
  r.put("/projects/:id/autopilot", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const next = autopilotOf({ ...p, settings: { ...p.settings, autopilot: { ...autopilotOf(p), ...(req.body ?? {}) as Partial<Autopilot> } } });
    await updateProject(p.id, { settings: { ...p.settings, autopilot: next } });
    return { autopilot: next };
  }));

  // ── Œuvres ──
  r.get("/projects/:id/artifacts", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    let q = admin().from("cb_artifacts").select("*").eq("project_id", p.id).order("position").order("created_at");
    if (req.query.archived !== "1") q = q.neq("status", "archived");
    const { data } = await q;
    const list = await withContent((data ?? []) as ArtifactRow[]);
    return { artifacts: list, assets: await assetMap(p.workspace_id, list.map((a) => a.content)) };
  }));
  r.post("/projects/:id/artifacts", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const a = await createArtifact(p, { name: String(req.body?.name ?? ""), format: req.body?.format, preset: req.body?.preset, width: req.body?.width, height: req.body?.height, unit: req.body?.unit, userId: me(res) });
    if (typeof req.body?.content === "string" && req.body.content.trim()) await writeVersion(a.id, req.body.content, { note: "Import", userId: me(res) });
    return { artifact: await getArtifact(a.id) };
  }));
  r.get("/artifacts/:id", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const [{ data: versions }, latest] = await Promise.all([
      admin().from("cb_versions").select("id, version, note, job_id, agent_id, user_id, created_at, agent:internal_agents(name)").eq("artifact_id", a.id).order("version", { ascending: false }).limit(100),
      latestVersion(a.id),
    ]);
    return { artifact: a, versions: versions ?? [], content: latest?.content ?? null, assets: await assetMap(p.workspace_id, [latest?.content]) };
  }));
  r.get("/artifacts/:id/versions/:n", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const v = await latestVersion(a.id, Number(req.params.n) || undefined);
    if (!v) throw new HttpError(404, "version introuvable");
    return { version: v, assets: await assetMap(p.workspace_id, [v.content]) };
  }));
  r.patch("/artifacts/:id", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    const patch: Partial<ArtifactRow> = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 120);
    if (["draft", "review", "approved", "archived"].includes(req.body?.status)) patch.status = req.body.status;
    if (Number.isFinite(Number(req.body?.position))) patch.position = Number(req.body.position);
    await updateArtifact(a.id, patch);
    return { artifact: await getArtifact(a.id) };
  }));
  r.delete("/artifacts/:id", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    await admin().from("cb_artifacts").delete().eq("id", a.id);
  }));
  r.post("/artifacts/:id/versions", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    const { version, warnings } = await writeVersion(a.id, String(req.body?.content ?? ""), { note: String(req.body?.note ?? "Retouche à la main"), userId: me(res) });
    return { version: { ...version, content: undefined }, warnings };
  }));
  r.post("/artifacts/:id/restore", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    const v = await latestVersion(a.id, Number(req.body?.version) || undefined);
    if (!v) throw new HttpError(404, "version introuvable");
    const { version } = await writeVersion(a.id, v.content, { note: `Retour à la version ${v.version}`, userId: me(res) });
    return { version: { ...version, content: undefined } };
  }));
  r.get("/artifacts/:id/export", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const as = req.query.format === "pdf" ? "pdf" : "png";
    const buf = await renderArtifact(p, a, { as, version: Number(req.query.version) || undefined, scale: Math.max(0.25, Math.min(4, Number(req.query.scale) || 1)) });
    const name = `${a.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "oeuvre"}.${as}`;
    res.setHeader("content-type", as === "pdf" ? "application/pdf" : "image/png");
    res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.end(buf);
  }));
  // Les contrôles mesurés du Studio : sur un brouillon (content) ou une version.
  r.post("/artifacts/:id/check", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    if (a.format === "scene3d" || a.format === "image") return { issues: [], skipped: true };
    const content = typeof req.body?.content === "string" ? req.body.content : undefined;
    const { issues } = await inspectArtifact(p, a, { content, version: Number(req.body?.version) || undefined });
    return { issues };
  }));
  // Décliner une œuvre en d'autres formats : une mission, un travail par format.
  r.post("/artifacts/:id/decline", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const director = await lead(p);
    const { mission, jobs } = await declineArtifact(p, a, { presets: Array.isArray(req.body?.presets) ? req.body.presets.map(String) : [], instructions: req.body?.instructions ? String(req.body.instructions) : null, agentId: director.id, userId: me(res) });
    return { mission, jobs };
  }));
  r.post("/artifacts/:id/snapshot", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const v = Number(req.body?.version) || a.version;
    const asset = await saveAsset({ workspaceId: p.workspace_id, projectId: p.id, userId: me(res), name: `snapshot-${a.id}-v${v}`, data: String(req.body?.data ?? ""), kind: "snapshot", describe: false });
    return { asset: publicAsset(asset) };
  }));

  // ── Remarques épinglées ──
  r.get("/artifacts/:id/comments", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    const { data } = await admin().from("cb_comments").select("*").eq("artifact_id", a.id).order("created_at");
    return { comments: data ?? [] };
  }));
  r.post("/artifacts/:id/comments", h(async (req, res) => {
    const { a } = await requireArtifact(res, req.params.id);
    const text = String(req.body?.text ?? "").trim();
    if (!text) throw new HttpError(400, "une remarque est requise");
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : null);
    return { comment: await insert("cb_comments", { artifact_id: a.id, version: Number(req.body?.version) || a.version, x: n(req.body?.x), y: n(req.body?.y), target: req.body?.target ? String(req.body.target).slice(0, 400) : null, text: text.slice(0, 2000), user_id: me(res) }) };
  }));
  const requireComment = async (res: Response, id: unknown) => {
    const { data } = await admin().from("cb_comments").select("id, artifact_id").eq("id", uuid(id, "remarque")).maybeSingle();
    if (!data) throw new HttpError(404, "remarque introuvable");
    await requireArtifact(res, (data as { artifact_id: string }).artifact_id);
    return data as { id: string; artifact_id: string };
  };
  r.patch("/comments/:id", h(async (req, res) => {
    const c = await requireComment(res, req.params.id);
    await admin().from("cb_comments").update({ resolved: req.body?.resolved === true }).eq("id", c.id);
  }));
  r.delete("/comments/:id", h(async (req, res) => { const c = await requireComment(res, req.params.id); await admin().from("cb_comments").delete().eq("id", c.id); }));
  r.post("/artifacts/:id/comments/send", h(async (req, res) => {
    const { a, p } = await requireArtifact(res, req.params.id);
    const { data } = await admin().from("cb_comments").select("*").eq("artifact_id", a.id).eq("resolved", false).order("created_at");
    const list = (data ?? []) as Array<{ id: string; x: number | null; y: number | null; target: string | null; text: string }>;
    if (!list.length) throw new HttpError(400, "aucune remarque ouverte");
    const pos = (x: number | null, y: number | null) => (x === null || y === null ? "" : ` (à ${Math.round(x * 100)} % de la largeur, ${Math.round(y * 100)} % de la hauteur${y < 0.33 ? ", en haut" : y > 0.66 ? ", en bas" : ""})`);
    const note = ["Remarques posées sur l'œuvre :", ...list.map((c, i) => `${i + 1}. ${c.text}${c.target ? ` [élément ${c.target}]` : ""}${pos(c.x, c.y)}`)].join("\n");
    const { data: last } = await admin().from("cb_jobs").select("*").eq("artifact_id", a.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const prev = last as JobRow | null;
    let job: JobRow;
    if (prev && ["review", "approved", "failed"].includes(prev.status)) { await reviseJob(prev.id, note); job = await getJob(prev.id); }
    else job = await createJob(p, { title: `Retoucher « ${a.name} »`, prompt: note, role: prev?.role ?? (a.format === "scene3d" ? "modeler" : "designer"), artifactId: a.id, userId: me(res) });
    await admin().from("cb_comments").update({ resolved: true }).in("id", list.map((c) => c.id));
    return { job };
  }));

  // ── Travaux ──
  r.get("/projects/:id/jobs", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const { data } = await admin().from("cb_jobs").select("*").eq("project_id", p.id).order("created_at", { ascending: false }).limit(200);
    return { jobs: data ?? [] };
  }));
  r.post("/projects/:id/jobs", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    return {
      job: await createJob(p, {
        title: String(req.body?.title ?? ""), prompt: String(req.body?.prompt ?? ""), role: req.body?.role, artifactId: req.body?.artifact_id ? uuid(req.body.artifact_id, "œuvre") : null,
        name: req.body?.name, format: req.body?.format, preset: req.body?.preset, assetIds: Array.isArray(req.body?.asset_ids) ? req.body.asset_ids.map(String) : [],
        start: typeof req.body?.start === "boolean" ? req.body.start : true, agentId: req.body?.agent_id ? uuid(req.body.agent_id, "agent") : null, userId: me(res),
      }),
    };
  }));
  r.get("/jobs/:id", h(async (req, res) => {
    const j = await requireJob(res, req.params.id);
    const after = Number(req.query.after ?? 0) || 0;
    const { data: events } = await admin().from("cb_job_events").select("*").eq("job_id", j.id).gt("id", after).order("id").limit(400);
    return { job: j, events: events ?? [] };
  }));
  r.post("/jobs/:id/:action", h(async (req, res) => {
    const j = await requireJob(res, req.params.id);
    switch (req.params.action) {
      case "start": await startJob(j.id); break;
      case "cancel": await cancelJob(j.id); break;
      case "approve": await approveJob(j.id, me(res)); break;
      case "reject": await rejectJob(j.id, req.body?.note); break;
      case "revise": await reviseJob(j.id, String(req.body?.note ?? "").trim() || "Reprends et améliore."); break;
      case "critique": return { critique: await critiqueJobNow(j.id) };
      default: throw new HttpError(404, "action inconnue");
    }
    return { job: await getJob(j.id) };
  }));

  // ── Missions ──
  r.get("/projects/:id/missions", h(async (req, res) => ({ missions: await listMissions((await requireProject(res, req.params.id)).id) })));
  r.post("/missions/:id/cancel", h(async (req, res) => {
    const m = await getMission(uuid(req.params.id, "mission"));
    await requireProject(res, m.project_id);
    return { mission: await cancelMission(m.id) };
  }));

  // ── Discussion ──
  r.get("/projects/:id/chat", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const messages = await listMessages(p.id, Number(req.query.before) || undefined);
    const ids = [...new Set(messages.flatMap((m) => m.asset_ids ?? []))];
    const { data } = ids.length ? await admin().from("cb_assets").select("*").in("id", ids) : { data: [] };
    return { messages, live: liveTurn(p.id), assets: Object.fromEntries(((data ?? []) as AssetRow[]).map((a) => [a.id, publicAsset(a)])) };
  }));
  r.post("/projects/:id/chat", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const mode: ChatMode = req.body?.mode === "chat" || req.body?.mode === "plan" ? req.body.mode : "build";
    const { user, done } = await startChat(p.id, me(res), String(req.body?.text ?? ""), mode, Array.isArray(req.body?.asset_ids) ? req.body.asset_ids.map(String) : []);
    if (req.body?.async === false) return { user, reply: await done };
    return { user };
  }));

  // ── Images ──
  r.post("/assets", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.body?.workspace_id);
    let projectId: string | null = null;
    if (req.body?.project_id) {
      const p = await requireProject(res, req.body.project_id);
      if (p.workspace_id !== ws) throw new HttpError(403, "projet d'un autre espace de travail");
      projectId = p.id;
    }
    const kind = req.body?.kind === "logo" ? "logo" : "reference";
    const a = await saveAsset({ workspaceId: ws, projectId, userId: me(res), name: String(req.body?.name ?? ""), data: String(req.body?.data ?? ""), kind, hint: typeof req.body?.hint === "string" ? req.body.hint : undefined, describe: true });
    return { asset: publicAsset(a) };
  }));
  r.get("/projects/:id/assets", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    let q = admin().from("cb_assets").select("*").eq("project_id", p.id).order("created_at", { ascending: false }).limit(300);
    q = req.query.kind ? q.eq("kind", String(req.query.kind)) : q.neq("kind", "snapshot");
    const { data } = await q;
    return { assets: ((data ?? []) as AssetRow[]).map(publicAsset) };
  }));
  r.get("/assets/:id", h(async (req, res) => ({ asset: publicAsset(await requireAsset(res, req.params.id)) })));
  r.patch("/assets/:id", h(async (req, res) => {
    const a = await requireAsset(res, req.params.id);
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 120);
    if (req.body?.kind === "logo" || req.body?.kind === "reference") patch.kind = req.body.kind;
    await admin().from("cb_assets").update(patch).eq("id", a.id);
    return { asset: publicAsset(await getAssetRow(a.id)) };
  }));
  r.post("/assets/:id/analyze", h(async (req, res) => {
    const a = await requireAsset(res, req.params.id);
    void analyzeAsset(a.id, typeof req.body?.hint === "string" ? req.body.hint : undefined);
    return { asset: publicAsset({ ...a, status: "analyzing" }) };
  }));
  r.delete("/assets/:id", h(async (req, res) => { await deleteAsset(await requireAsset(res, req.params.id)); }));
  r.post("/projects/:id/generate", h(async (req, res) => {
    const p = await requireProject(res, req.params.id);
    const a = await generateAsset({ workspaceId: p.workspace_id, projectId: p.id, userId: me(res), prompt: String(req.body?.prompt ?? ""), ratio: String(req.body?.ratio ?? "1:1"), name: req.body?.name });
    return { asset: publicAsset(a) };
  }));

  return r;
}

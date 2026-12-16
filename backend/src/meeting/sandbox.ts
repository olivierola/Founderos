// Un bac à sable des réunions, pour essayer l'interface sans clé ni service
// externe : un backend complet sur une base en mémoire, un agent prêt, et de
// faux Deepgram, ElevenLabs et modèle qui jouent une petite réunion.
//
//   npx tsx src/meeting/sandbox.ts            (dans backend/)
//
// puis un front branché dessus (les valeurs sont affichées au démarrage) :
//   VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… VITE_API_URL=… npx vite --port 5174
//
// Rien n'est écrit dans la base locale habituelle (backend/.data/pg).

const PORT = Number(process.env.SANDBOX_PORT ?? 18_900);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET ??= "sandbox-secret-sandbox-secret-sandbox-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-meeting-sandbox-${process.pid}`;
process.env.MGMT_PORT = "0";
process.env.HARNESS_AGENTS = "0";
for (const k of ["AUTH_SMTP_HOST", "RESEND_API_KEY", "MEETING_REFLEX_MODEL", "ATTENDEE_URL", "OPENROUTER_API_KEY"]) delete process.env[k];

import { readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

/** SANDBOX_REAL_VOICE=1 : la vraie écoute et la vraie voix (Deepgram, ElevenLabs), le modèle reste simulé. */
const REAL_VOICE = process.env.SANDBOX_REAL_VOICE === "1";

/** Quelques clés d'un fichier .env, sans charger le reste (base, auth : le bac à sable a les siennes). */
function readEnvKeys(file: string, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { return out; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && names.includes(m[1]) && m[2].trim()) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

const SCRIPT = [
  { after: 1500, text: "Léa, tu m'entends ?" },
  { after: 9000, text: "Bon, on fait le point : la livraison est prévue jeudi et le budget tient." },
  { after: 9000, text: "Léa, tu peux noter qu'Inès envoie le devis vendredi ?" },
];

/** Une voix de synthèse factice : une note douce, 40 ms par caractère. */
function tone(chars: number): Buffer {
  const n = Math.min(16_000 * 4, chars * 640);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / 16_000) * 2500), i * 2);
  return buf;
}

async function main() {
  // ── Le faux modèle ──
  const llm = createHttp((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      const system = String(body.messages?.[0]?.content ?? "");
      const user = String(body.messages?.at(-1)?.content ?? "");
      const last = user.split("\n---\n").at(-1) ?? "";
      let text = "SILENT";
      if (/compte rendu/.test(system)) {
        text = JSON.stringify({
          summary: "Point d'avancement : la livraison est confirmée pour jeudi et le budget tient. Inès envoie le devis vendredi.",
          decisions: ["Livraison jeudi"], actions: [{ text: "Envoyer le devis", owner: "Inès", due: "vendredi" }],
          questions: ["Faut-il prévenir le client du calendrier ?"], memory: [],
        });
      } else if (/notes d'une réunion/.test(system)) text = "Livraison prévue jeudi, budget tenu.";
      else if (/m'entends/.test(last)) text = "SAY: Oui, je t'entends très bien. Je prends des notes.";
      else if (/livraison/i.test(last) && /l[ée]a/i.test(last)) text = "SAY: La livraison est prévue jeudi 3 décembre.\nCHAT: Livraison : jeudi 3 décembre.";
      else if (/devis/.test(last)) text = "SAY: C'est noté : Inès envoie le devis vendredi.\nCHAT: Action notée : devis par Inès, vendredi.";
      else if (/message du chat/.test(last)) text = "CHAT: Bien reçu, je note.";
      if (!body.stream) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: text } }], usage: { prompt_tokens: 50, completion_tokens: 10 } }));
        return;
      }
      res.setHeader("Content-Type", "text/event-stream");
      for (const piece of text.match(/.{1,8}/gs) ?? []) res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: piece } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ model: body.model, choices: [], usage: { prompt_tokens: 80, completion_tokens: 8 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => llm.listen(0, "127.0.0.1", () => r()));

  // ── La fausse voix ──
  const tts = createHttp((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      if (req.url?.startsWith("/v1/voices")) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ voices: [{ voice_id: "voix-1", name: "Sarah", labels: { gender: "female", accent: "american" } }, { voice_id: "voix-2", name: "Daniel", labels: { gender: "male", accent: "british" } }] }));
        return;
      }
      const text = String(JSON.parse(raw || "{}").text ?? "");
      res.setHeader("Content-Type", "audio/pcm");
      res.end(tone(text.length));
    });
  });
  await new Promise<void>((r) => tts.listen(0, "127.0.0.1", () => r()));

  // ── La fausse écoute : la réunion se déroule tant que de l'audio arrive ──
  const dg = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  dg.on("connection", (ws) => {
    let started = false;
    ws.on("message", (_d, isBinary) => {
      if (!isBinary || started) return;
      started = true;
      let at = 0;
      for (const step of SCRIPT) {
        at += step.after;
        setTimeout(() => {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(JSON.stringify({ type: "Results", is_final: false, speech_final: false, channel: { alternatives: [{ transcript: step.text.split(" ").slice(0, 2).join(" "), words: [] }] } }));
          ws.send(JSON.stringify({ type: "Results", is_final: true, speech_final: true, channel: { alternatives: [{ transcript: step.text, words: [] }] } }));
        }, at);
      }
    });
  });
  await new Promise<void>((r) => dg.on("listening", () => r()));

  Object.assign(process.env, {
    LLM_UPSTREAM: "litellm", LLM_BASE_URL: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`, LLM_API_KEY: "sandbox",
    LLM_MODEL_DEFAULT: "sandbox-std", LLM_MODEL_HEAVY: "sandbox-heavy", LLM_MODEL_LIGHT: "sandbox-light",
  });
  if (REAL_VOICE) {
    // La vraie écoute et la vraie voix : les clés de backend/.env.self, et elles seules.
    const keys = readEnvKeys(".env.self", ["DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY"]);
    if (!keys.DEEPGRAM_API_KEY) throw new Error("SANDBOX_REAL_VOICE=1 : DEEPGRAM_API_KEY absente de backend/.env.self");
    Object.assign(process.env, keys);
  } else {
    Object.assign(process.env, {
      DEEPGRAM_API_KEY: "sandbox", DEEPGRAM_LISTEN_URL: `ws://127.0.0.1:${(dg.address() as AddressInfo).port}/v1/listen`,
      ELEVENLABS_API_KEY: "sandbox", ELEVENLABS_API_URL: `http://127.0.0.1:${(tts.address() as AddressInfo).port}`,
    });
  }

  const { env } = await import("../env.ts");
  const { startPlatform } = await import("../platform/platform.ts");
  const { createServer } = await import("../server.ts");
  const { createClient } = await import("@supabase/supabase-js");
  const { startMeetings } = await import("./manager.ts");
  const platform = await startPlatform({
    ...env.platform!, publicUrl: env.functionsUrl, anonKey: env.supabaseAnonKey, serviceKey: env.supabaseServiceRoleKey, workers: false,
  }, () => {});
  const server = createServer(undefined, { platform });
  await new Promise<void>((r) => server.listen(PORT, r));

  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(env.functionsUrl, env.supabaseServiceRoleKey, opts);
  const email = "camille@sandbox.test";
  const password = "bac-a-sable-reunions";
  const anon = createClient(env.functionsUrl, env.supabaseAnonKey, opts);
  const su = await anon.auth.signUp({ email, password });
  if (su.error) throw su.error;
  const userId = su.data.user!.id;
  await admin.from("profiles").upsert({ id: userId, full_name: "Camille Durand" });
  await admin.from("user_onboarding_profiles").upsert({ user_id: userId, skipped_at: new Date().toISOString() });
  const { data: ws } = await admin.from("workspaces").insert({ name: "Acme", slug: "acme" }).select("id, slug").single();
  await admin.from("workspace_members").upsert({ workspace_id: ws!.id, user_id: userId, role: "owner" });
  await admin.from("workspace_subscriptions").upsert({ workspace_id: ws!.id, plan_code: "enterprise" }, { onConflict: "workspace_id" });
  const { data: project } = await admin.from("projects").insert({ workspace_id: ws!.id, name: "Produit", slug: "produit" }).select("id, slug").single();
  await admin.from("project_members").upsert({ project_id: project!.id, user_id: userId, role: "owner" }).then(() => {}, () => {});
  const { data: dash } = await admin.from("service_dashboards").insert({ workspace_id: ws!.id, project_id: project!.id, name: "Opérations" }).select("id").single();
  const { data: agent } = await admin.from("internal_agents").insert({
    workspace_id: ws!.id, project_id: project!.id, service_dashboard_id: dash!.id, name: "Léa", persona: "analyste des opérations",
    created_by: userId, meeting_enabled: true,
    meeting_settings: { voice_provider: process.env.ELEVENLABS_API_KEY ? "elevenlabs" : "deepgram", speaking_mode: "on_demand", language: "fr" },
  }).select("id").single();
  await startMeetings(admin);

  const agentUrl = `/app/${ws!.slug}/${project!.slug}/service/${dash!.id}/agent/${agent!.id}`;
  console.log(JSON.stringify({
    ready: true, backend: env.functionsUrl, email, password, agentUrl,
    vite: { VITE_SUPABASE_URL: env.functionsUrl, VITE_SUPABASE_ANON_KEY: env.supabaseAnonKey, VITE_API_URL: env.functionsUrl },
  }));
}

main().catch((err) => {
  console.error("[sandbox]", err);
  process.exit(1);
});

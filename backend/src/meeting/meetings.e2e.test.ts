// Les réunions de bout en bout, sur le vrai serveur auto-hébergé (base PGlite
// neuve) : l'API /meeting/v1, la salle d'essai par WebSocket, la chaîne voix
// complète (audio → transcription → réflexe → synthèse → audio), le chat, les
// commandes, le compte rendu. Deepgram, ElevenLabs et le modèle sont simulés
// par de petits serveurs locaux : aucun service payant.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

const PORT = Number(process.env.MEETING_E2E_PORT ?? 18_811);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-meeting-e2e-${process.pid}`;
process.env.MGMT_PORT = "0";
process.env.HARNESS_AGENTS = "0";
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;
delete process.env.MEETING_REFLEX_MODEL;
delete process.env.ATTENDEE_URL;

import assert from "node:assert/strict";
import { createServer as createHttp, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import WebSocket, { WebSocketServer } from "ws";

const skip = process.env.PLATFORM_E2E === "0";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("condition jamais remplie");
    await wait(50);
  }
}

describe("réunions : API, salle d'essai, chaîne voix", { skip, timeout: 240_000 }, () => {
  let server: import("node:http").Server;
  let platform: import("../platform/platform.ts").Platform;
  let fakeLlm: HttpServer;
  let fakeTts: HttpServer;
  let fakeDg: WebSocketServer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  const token: Record<string, string> = {};
  const id: Record<string, string> = {};
  const llmCalls: Array<{ stream: boolean; system: string; user: string }> = [];
  let ttsCalls = 0;
  const stamp = Date.now();
  const api = (path: string, who: string, body?: unknown) => fetch(`http://localhost:${PORT}/meeting/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token[who]}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  before(async () => {
    // ── Le faux modèle : réflexe en flux, notes et compte rendu d'un bloc ──
    fakeLlm = createHttp((req, res) => {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = JSON.parse(raw || "{}");
        const system = String(body.messages?.[0]?.content ?? "");
        const user = String(body.messages?.at(-1)?.content ?? "");
        llmCalls.push({ stream: !!body.stream, system, user });
        // Le réflexe se décide sur le dernier énoncé (après « --- »), pas sur la transcription.
        const last = user.split("\n---\n").at(-1) ?? "";
        let text = "SILENT";
        if (/compte rendu/.test(system)) {
          text = JSON.stringify({ summary: "Essai de la salle : Léa entend et répond.", decisions: ["Garder la voix ElevenLabs"], actions: [{ text: "Tester sur Teams", owner: "Camille", due: "demain" }], questions: [], memory: [] });
        } else if (/m'entends/.test(last)) text = "SAY: Oui, je t'entends bien.";
        else if (/message du chat/.test(last)) text = "CHAT: Bien reçu, je note.";
        if (!body.stream) {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: text } }], usage: { prompt_tokens: 50, completion_tokens: 10 } }));
          return;
        }
        res.setHeader("Content-Type", "text/event-stream");
        for (const piece of text.match(/.{1,6}/gs) ?? []) res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: piece } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model: body.model, choices: [], usage: { prompt_tokens: 80, completion_tokens: 8 } })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((r) => fakeLlm.listen(0, "127.0.0.1", () => r()));

    // ── La fausse ElevenLabs : 100 ms de PCM 16 kHz par phrase ──
    fakeTts = createHttp((req, res) => {
      req.resume();
      req.on("end", () => {
        ttsCalls++;
        assert.match(String(req.url), /\/v1\/text-to-speech\/[^/]+\/stream\?output_format=pcm_16000/);
        res.setHeader("Content-Type", "audio/pcm");
        res.end(Buffer.alloc(3200, 1));
      });
    });
    await new Promise<void>((r) => fakeTts.listen(0, "127.0.0.1", () => r()));

    // ── Le faux Deepgram : au premier audio reçu, une phrase entendue ──
    fakeDg = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    fakeDg.on("connection", (ws) => {
      let said = false;
      ws.on("message", (data, isBinary) => {
        if (!isBinary || said) return;
        said = true;
        ws.send(JSON.stringify({ type: "Results", is_final: true, speech_final: true, channel: { alternatives: [{ transcript: "Léa, tu m'entends ?", words: [] }] } }));
      });
    });
    await new Promise<void>((r) => fakeDg.on("listening", () => r()));

    Object.assign(process.env, {
      LLM_UPSTREAM: "litellm", LLM_BASE_URL: `http://127.0.0.1:${(fakeLlm.address() as AddressInfo).port}/v1`, LLM_API_KEY: "test",
      LLM_MODEL_DEFAULT: "e2e-std", LLM_MODEL_HEAVY: "e2e-heavy", LLM_MODEL_LIGHT: "e2e-light",
      DEEPGRAM_API_KEY: "test", DEEPGRAM_LISTEN_URL: `ws://127.0.0.1:${(fakeDg.address() as AddressInfo).port}/v1/listen`,
      ELEVENLABS_API_KEY: "test", ELEVENLABS_API_URL: `http://127.0.0.1:${(fakeTts.address() as AddressInfo).port}`,
    });
    const { resetUpstreamCaches } = await import("../edge/_shared/llm-upstream.ts");
    resetUpstreamCaches();

    const { env } = await import("../env.ts");
    const { startPlatform } = await import("../platform/platform.ts");
    const { createServer } = await import("../server.ts");
    const { createClient } = await import("@supabase/supabase-js");
    const { startMeetings } = await import("./manager.ts");
    platform = await startPlatform({
      ...env.platform!, publicUrl: env.functionsUrl, anonKey: env.supabaseAnonKey, serviceKey: env.supabaseServiceRoleKey, workers: false,
    }, () => {});
    server = createServer(undefined, { platform });
    await new Promise<void>((r) => server.listen(PORT, r));
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    admin = createClient(env.functionsUrl, env.supabaseServiceRoleKey, opts);
    for (const who of ["camille", "intrus"]) {
      const c = createClient(env.functionsUrl, env.supabaseAnonKey, opts);
      const su = await c.auth.signUp({ email: `${who}-${stamp}@example.com`, password: "correct horse battery staple" });
      assert.equal(su.error, null, su.error?.message);
      id[who] = su.data.user!.id;
      token[who] = su.data.session!.access_token;
    }
    await admin.from("profiles").upsert({ id: id.camille, full_name: "Camille Durand" });
    const { data: ws } = await admin.from("workspaces").insert({ name: "Espace", slug: `espace-meet-${stamp}` }).select("id").single();
    id.ws = ws.id;
    await admin.from("workspace_members").upsert([{ workspace_id: id.ws, user_id: id.camille, role: "owner" }]);
    await admin.from("workspace_subscriptions").upsert({ workspace_id: id.ws, plan_code: "enterprise" }, { onConflict: "workspace_id" });
    const { data: project } = await admin.from("projects").insert({ workspace_id: id.ws, name: "Projet", slug: `projet-${stamp}` }).select("id").single();
    id.project = project.id;
    const agent = async (name: string, enabled: boolean) => (await admin.from("internal_agents").insert({
      workspace_id: id.ws, project_id: id.project, name, created_by: id.camille,
      meeting_enabled: enabled, meeting_settings: { voice_provider: "elevenlabs", speaking_mode: "on_demand" },
    }).select("id").single()).data.id as string;
    id.lea = await agent("Léa", true);
    id.off = await agent("Hugo", false);
    await startMeetings(admin);
  });

  after(async () => {
    const { stopMeetings } = await import("./manager.ts");
    await stopMeetings();
    server?.closeAllConnections?.();
    await new Promise<void>((r) => server?.close(() => r()) ?? r());
    await platform?.close().catch(() => {});
    fakeLlm?.close();
    fakeTts?.close();
    fakeDg?.close();
  });

  it("dit ce qui est prêt", async () => {
    const res = await api("/status", "camille");
    assert.equal(res.status, 200);
    const s = await res.json();
    assert.equal(s.stt, true);
    assert.equal(s.voice.elevenlabs, true);
    assert.equal(s.transports.web, true);
    assert.equal(s.running, true);
    assert.equal((await api("/status", "personne")).status, 401);
  });

  it("refuse un inconnu, un agent sans la fonction, un lien non reconnu", async () => {
    assert.equal((await api("/meetings", "intrus", { agent_id: id.lea, test_room: true })).status, 403);
    assert.equal((await api("/meetings", "camille", { agent_id: id.off, test_room: true })).status, 409);
    const bad = await api("/meetings", "camille", { agent_id: id.lea, meeting_url: "https://example.com/reunion" });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /Teams, Google Meet, Zoom ou Webex/);
  });

  it("fait entendre la voix de l'agent (aperçu WAV)", async () => {
    const res = await api("/voice-preview", "camille", { agent_id: id.lea });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/wav");
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString(), "RIFF");
    assert.equal(buf.length, 44 + 3200);
  });

  it("salle d'essai : entrer, être salué, parler, écrire, partir, recevoir le compte rendu", async () => {
    const created = await api("/meetings", "camille", { agent_id: id.lea, test_room: true });
    assert.equal(created.status, 201);
    const { meeting } = await created.json();
    id.meeting = meeting.id;
    assert.equal(meeting.platform, "web");
    assert.equal(meeting.transport, "web");
    assert.equal(meeting.invited_by, id.camille);

    const { meetingManager } = await import("./manager.ts");
    await until(() => meetingManager()?.roomTransport(meeting.id));

    // Un inconnu n'entre pas dans la salle.
    const refused = new WebSocket(`ws://localhost:${PORT}/meeting/v1/room?m=${meeting.id}&token=${token.intrus}&rate=16000`);
    await new Promise<void>((r) => { refused.on("error", () => r()); refused.on("unexpected-response", () => r()); });

    const ws = new WebSocket(`ws://localhost:${PORT}/meeting/v1/room?m=${meeting.id}&token=${token.camille}&rate=16000`);
    const chats: Array<{ author: string; text: string }> = [];
    let audioBytes = 0;
    ws.on("message", (data, isBinary) => {
      if (isBinary) { audioBytes += (data as Buffer).length; return; }
      const m = JSON.parse(data.toString());
      if (m.type === "chat") chats.push({ author: m.author, text: m.text });
    });
    await new Promise<void>((r) => ws.on("open", () => r()));
    await until(async () => (await admin.from("agent_meetings").select("status").eq("id", meeting.id).single()).data.status === "in_call");

    // L'annonce d'entrée : dite, et écrite avec le nom du principal.
    const hello = await until(() => chats.find((c) => /Bonjour, je suis Léa/.test(c.text)));
    assert.equal(hello.author, "Léa (IA)");
    assert.match(hello.text, /compte rendu ira à Camille Durand/);
    await until(() => audioBytes > 0);

    // Parler : le faux Deepgram entend « Léa, tu m'entends ? », l'agent répond à voix haute.
    const before = audioBytes;
    ws.send(Buffer.alloc(3200), { binary: true });
    await until(async () => {
      const { data } = await admin.from("agent_meeting_utterances").select("speaker_name, text, by_agent").eq("meeting_id", meeting.id).eq("by_agent", true).eq("kind", "speech");
      return (data ?? []).some((u: { text: string }) => u.text === "Oui, je t'entends bien.");
    });
    assert.ok(audioBytes > before, "la réponse est jouée dans la salle");
    const { data: heard } = await admin.from("agent_meeting_utterances").select("speaker_name, text").eq("meeting_id", meeting.id).eq("by_agent", false);
    assert.deepEqual(heard, [{ speaker_name: "Camille Durand", text: "Léa, tu m'entends ?" }]);
    const reflex = llmCalls.find((c) => c.stream && /m'entends/.test(c.user))!;
    assert.match(reflex.system, /Tu es Léa/);
    assert.match(reflex.system, /validée par Camille Durand/);
    assert.match(reflex.user, /Il s'adresse à toi\./);
    const { data: spoke } = await admin.from("agent_meeting_events").select("kind, latency_ms").eq("meeting_id", meeting.id).eq("kind", "spoke");
    assert.ok(spoke.length >= 2, "l'annonce et la réponse");

    // Écrire : la salle adresse le chat à l'agent, il répond par écrit.
    ws.send(JSON.stringify({ type: "chat", text: "Tu peux noter la date ?" }));
    await until(() => chats.find((c) => c.text === "Bien reçu, je note."));

    // Une consigne privée depuis l'application, puis le micro coupé.
    assert.equal((await api(`/meetings/${meeting.id}/control`, "camille", { action: "whisper", text: "Reste bref." })).status, 200);
    assert.equal((await api(`/meetings/${meeting.id}/control`, "camille", { action: "mute" })).status, 200);
    assert.equal((await admin.from("agent_meetings").select("muted").eq("id", meeting.id).single()).data.muted, true);
    assert.equal((await api(`/meetings/${meeting.id}/control`, "intrus", { action: "leave" })).status, 403);

    // Partir : la réunion se clôt, le compte rendu arrive.
    const ended = new Promise<void>((r) => ws.on("close", () => r()));
    assert.equal((await api(`/meetings/${meeting.id}/control`, "camille", { action: "leave" })).status, 200);
    await ended;
    const done = await until(async () => {
      const { data } = await admin.from("agent_meetings").select("status, summary, usage, started_at, ended_at").eq("id", meeting.id).single();
      return data.summary ? data : null;
    });
    assert.equal(done.status, "ended");
    assert.equal(done.summary, "Essai de la salle : Léa entend et répond.");
    assert.ok(done.started_at && done.ended_at);
    assert.equal(done.usage.voice, "elevenlabs");
    assert.ok(done.usage.tts_chars > 0 && done.usage.reflex_calls >= 2);
    const { data: outputs } = await admin.from("agent_meeting_outputs").select("kind, text, owner_name, status").eq("meeting_id", meeting.id).order("kind");
    assert.deepEqual(outputs, [
      { kind: "action", text: "Tester sur Teams", owner_name: "Camille", status: "open" },
      { kind: "decision", text: "Garder la voix ElevenLabs", owner_name: null, status: "open" },
    ]);
    assert.ok(ttsCalls >= 2);
    // La mémoire de l'agent garde la réunion.
    await until(async () => {
      const { data } = await admin.from("internal_agent_memories").select("content").eq("agent_id", id.lea);
      return (data ?? []).some((m: { content: string }) => /Salle d'essai/.test(m.content));
    });
  });

  it("une action du compte rendu se classe dans le suivi, ou s'écarte", async () => {
    const { data: rows } = await admin.from("agent_meeting_outputs").select("id, kind").eq("meeting_id", id.meeting);
    const action = rows.find((r: { kind: string }) => r.kind === "action");
    const decision = rows.find((r: { kind: string }) => r.kind === "decision");
    assert.equal((await api(`/meetings/${id.meeting}/outputs/${decision.id}`, "camille", { action: "file" })).status, 400);
    const filed = await api(`/meetings/${id.meeting}/outputs/${action.id}`, "camille", { action: "file" });
    const body = await filed.json();
    assert.equal(filed.status, 200, JSON.stringify(body));
    assert.equal(body.status, "filed");
    const { data: issue } = await admin.from("pj_issues").select("name").eq("id", body.issue_id).single();
    assert.equal(issue.name, "Tester sur Teams");
    assert.equal((await api(`/meetings/${id.meeting}/outputs/${decision.id}`, "camille", { action: "dismiss" })).status, 200);
  });

  it("l'agenda inscrit ses réunions, restreintes s'il y a un externe, et retire celles annulées", async () => {
    const { meetingManager } = await import("./manager.ts");
    const { meetingSettingsOf } = await import("./settings.ts");
    const m = meetingManager()!;
    const ics = (start: Date) => start.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const t1 = new Date(Date.now() + 2 * 3_600_000);
    const t2 = new Date(Date.now() + 5 * 3_600_000);
    const event = (uid: string, at: Date, who: string[], link = "https://meet.google.com/abc-defg-hij") => [
      "BEGIN:VEVENT", `UID:${uid}`, `DTSTART:${ics(at)}`, `SUMMARY:Réunion ${uid}`, `LOCATION:${link}`,
      ...who.map((w) => `ATTENDEE:mailto:${w}`), "END:VEVENT",
    ];
    const feed = (...events: string[][]) => ["BEGIN:VCALENDAR", ...events.flat(), "END:VCALENDAR"].join("\r\n");
    const { data: agent } = await admin.from("internal_agents").select("*").eq("id", id.lea).single();
    const settings = meetingSettingsOf({ ...agent.meeting_settings, auto_join: "all", calendar_ics_url: "https://agenda.example/basic.ics" });
    const internal = event("interne", t1, [`camille-${stamp}@example.com`, "ines@example.com"]);
    const external = event("client", t2, [`camille-${stamp}@example.com`, "jo@client.com"]);
    const noLink = event("sans-lien", t1, [], "Salle 3");
    assert.equal(await m.syncCalendar(agent, settings, feed(internal, external, noLink)), 2);
    // Relire le même agenda ne crée rien de plus.
    assert.equal(await m.syncCalendar(agent, settings, feed(internal, external, noLink)), 0);
    const rows = async () => (await admin.from("agent_meetings").select("external_event_uid, confidentiality, status, platform")
      .eq("agent_id", id.lea).not("external_event_uid", "is", null).order("external_event_uid")).data;
    assert.deepEqual(await rows(), [
      { external_event_uid: "client", confidentiality: "external", status: "scheduled", platform: "meet" },
      { external_event_uid: "interne", confidentiality: "internal", status: "scheduled", platform: "meet" },
    ]);
    // La réunion client disparaît de l'agenda : elle n'est plus attendue.
    await m.syncCalendar(agent, settings, feed(internal));
    assert.equal((await rows()).find((r: { external_event_uid: string }) => r.external_event_uid === "client").status, "cancelled");
  });

  it("passé la durée de conservation, la transcription s'efface ; le compte rendu reste", async () => {
    const { meetingManager } = await import("./manager.ts");
    const { data: agent } = await admin.from("internal_agents").select("meeting_settings").eq("id", id.lea).single();
    await admin.from("internal_agents").update({ meeting_settings: { ...agent.meeting_settings, retention_days: 1 } }).eq("id", id.lea);
    await admin.from("agent_meetings").update({ ended_at: new Date(Date.now() - 3 * 86_400_000).toISOString() }).eq("id", id.meeting);
    const before = (await admin.from("agent_meeting_utterances").select("id").eq("meeting_id", id.meeting)).data.length;
    assert.ok(before > 0);
    assert.equal(await meetingManager()!.purgeTranscripts(), 1);
    assert.equal((await admin.from("agent_meeting_utterances").select("id").eq("meeting_id", id.meeting)).data.length, 0);
    const { data: m } = await admin.from("agent_meetings").select("summary, transcript_purged_at").eq("id", id.meeting).single();
    assert.equal(m.summary, "Essai de la salle : Léa entend et répond.");
    assert.ok(m.transcript_purged_at);
    assert.equal((await admin.from("agent_meeting_outputs").select("id").eq("meeting_id", id.meeting)).data.length, 2);
    // Déjà effacée : rien à refaire.
    assert.equal(await meetingManager()!.purgeTranscripts(), 0);
  });

  it("une réunion prévue se programme, puis s'annule", async () => {
    const at = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const created = await api("/meetings", "camille", { agent_id: id.lea, meeting_url: "https://meet.google.com/abc-defg-hij", scheduled_at: at, title: "Revue" });
    assert.equal(created.status, 201);
    const { meeting } = await created.json();
    assert.equal(meeting.status, "scheduled");
    assert.equal(meeting.platform, "meet");
    assert.equal(meeting.transport, "browser");
    assert.equal((await api(`/meetings/${meeting.id}/control`, "camille", { action: "cancel" })).status, 200);
    assert.equal((await admin.from("agent_meetings").select("status").eq("id", meeting.id).single()).data.status, "cancelled");
  });
});

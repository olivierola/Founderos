import { Deno, FUNCTIONS_URL, defineHandler } from "../../compat/index.ts";

// slack-gateway — connect internal agents to Slack and route channel messages.
//
// One function, three entry points (Slack registers ONE URL for both OAuth and
// Events; we disambiguate by method/query):
//   • GET  ?install=1&agent_id=…&return_to=… → 302 to Slack's OAuth consent.
//   • GET  ?code=…&state=…                    → OAuth callback: exchange + store.
//   • POST (JSON, signed)                     → Slack Events API (app_mention…).
//
// Inbound mirrors project-inbox-post's dispatchAgent, MINUS the read-after-call:
// the agent's reply is posted back to the Slack thread by internal-agent-run's
// finalizeChatSuccess (the run is durable/async), using the binding we store on
// the conversation.

import { jsonResponse } from "../_shared/cors.ts";
import { createServiceClient } from "../_shared/supabase-admin.ts";
import { decideApprovalFromChannel } from "../_shared/channel-approval.ts";
import { bindingForUpdate, insertChannelMessage } from "../_shared/turn-principal.ts";
import { postToChannel } from "../../agents/finalize.ts";
import { ambientShouldReply, joinFromChannel } from "../../meeting/channel-presence.ts";

const SLACK_CLIENT_ID = Deno.env.get("SLACK_CLIENT_ID") ?? "";
const SLACK_CLIENT_SECRET = Deno.env.get("SLACK_CLIENT_SECRET") ?? "";
const SLACK_SIGNING_SECRET = Deno.env.get("SLACK_SIGNING_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_BASE_URL = (Deno.env.get("APP_BASE_URL") ?? "").replace(/\/$/, "");

const REDIRECT_URI = `${FUNCTIONS_URL}/functions/v1/slack-gateway`;
// chat:write.customize : une seule app Slack, et chaque agent écrit sous son
// nom. channels:history / groups:history servent aussi le mode « ambient »
// (événements message.channels et message.groups à abonner dans l'app).
const SCOPES = [
  "app_mentions:read", "chat:write", "chat:write.customize", "channels:history", "channels:read",
  "groups:history", "im:history", "im:read", "users:read",
].join(",");

const b64u = {
  encode: (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  decode: (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/")))),
};

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

// ── Slack request signature (HMAC-SHA256 over `v0:{ts}:{rawBody}`) ─────────────
async function verifySlackSignature(raw: string, ts: string | null, sig: string | null): Promise<boolean> {
  if (!ts || !sig || !SLACK_SIGNING_SECRET) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // 5-min window
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(SLACK_SIGNING_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v0:${ts}:${raw}`));
  const hex = "v0=" + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  // constant-time-ish compare
  if (hex.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

// Turn a Slack "mission: …" request into a real tracked mission + launch it.
async function createMissionFromSlack(
  admin: ReturnType<typeof createServiceClient>,
  channel: { id: string; agent_id: string; workspace_id: string; project_id: string },
  brief: string,
  slackChannel: string,
  threadRef: string,
) {
  const title = brief.replace(/\s+/g, " ").slice(0, 80) || "Mission";
  const { data: mission } = await admin.from("internal_agent_missions").insert({
    agent_id: channel.agent_id, workspace_id: channel.workspace_id, project_id: channel.project_id,
    title, brief, status: "active", board_column: "todo",
    channel_id: channel.id, external_channel_ref: slackChannel, external_thread_ref: threadRef,
  }).select("id, title").single();
  if (!mission) return;

  const { data: run } = await admin.from("internal_agent_runs").insert({
    mission_id: mission.id, agent_id: channel.agent_id, workspace_id: channel.workspace_id,
    project_id: channel.project_id, status: "queued", triggered_via: "api",
  }).select("id").single();
  if (run && SUPABASE_URL && SERVICE_KEY) {
    fetch(`${FUNCTIONS_URL}/functions/v1/internal-agent-run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: channel.agent_id, mode: "mission", run_id: run.id }),
    }).catch(() => {});
  }

  // Immediate ack in the thread (the completion report is posted by the run finalizer).
  const { data: tok } = await admin
    .from("internal_agent_channel_tokens").select("access_token").eq("channel_id", channel.id).maybeSingle();
  if (tok?.access_token) {
    await slackPost(tok.access_token, "chat.postMessage", {
      channel: slackChannel, thread_ts: threadRef || undefined,
      text: `🚀 Mission créée : *${mission.title}*\nJe m'y mets — je posterai le résultat ici quand ce sera terminé. (Suivi dans l'onglet *Missions*.)`,
    });
  }
}

async function slackPost(token: string, method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  return await r.json().catch(() => ({}));
}

// ── OAuth: build the consent URL ──────────────────────────────────────────────
function handleInstall(url: URL): Response {
  const agentId = url.searchParams.get("agent_id") ?? "";
  const returnTo = url.searchParams.get("return_to") ?? "/";
  if (!agentId) return jsonResponse({ error: "agent_id required" }, { status: 400 });
  const state = b64u.encode(JSON.stringify({ a: agentId, r: returnTo }));
  const authorize = new URL("https://slack.com/oauth/v2/authorize");
  authorize.searchParams.set("client_id", SLACK_CLIENT_ID);
  authorize.searchParams.set("scope", SCOPES);
  authorize.searchParams.set("redirect_uri", REDIRECT_URI);
  authorize.searchParams.set("state", state);
  return redirect(authorize.toString());
}

// ── OAuth: exchange the code, store the connection + token ────────────────────
async function handleOAuthCallback(url: URL): Promise<Response> {
  const code = url.searchParams.get("code") ?? "";
  let agentId = "", returnTo = "/";
  try {
    const st = JSON.parse(b64u.decode(url.searchParams.get("state") ?? ""));
    agentId = String(st.a ?? ""); returnTo = String(st.r ?? "/");
  } catch { /* ignore */ }
  const backTo = (p: string) => redirect(`${APP_BASE_URL}${returnTo.startsWith("/") ? returnTo : "/"}?slack=${p}`);
  if (!code || !agentId) return backTo("error");

  const form = new URLSearchParams({
    client_id: SLACK_CLIENT_ID, client_secret: SLACK_CLIENT_SECRET, code, redirect_uri: REDIRECT_URI,
  });
  const res = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form,
  });
  const j = await res.json().catch(() => ({} as any));
  if (!j.ok || !j.access_token) return backTo("error");

  const admin = createServiceClient();
  const { data: agent } = await admin
    .from("internal_agents").select("id, workspace_id, project_id, created_by")
    .eq("id", agentId).maybeSingle();
  if (!agent) return backTo("error");

  const { data: channel } = await admin
    .from("internal_agent_channels")
    .upsert({
      workspace_id: agent.workspace_id, project_id: agent.project_id, agent_id: agent.id,
      provider: "slack", external_team_id: j.team?.id ?? null, team_name: j.team?.name ?? null,
      bot_user_id: j.bot_user_id ?? null, enabled: true, created_by: agent.created_by ?? null,
    }, { onConflict: "provider,external_team_id,agent_id" })
    .select("id").single();

  if (channel) {
    await admin.from("internal_agent_channel_tokens").upsert({
      channel_id: channel.id, access_token: j.access_token, scope: j.scope ?? null,
    });
  }
  return backTo("connected");
}

// ── Events API ────────────────────────────────────────────────────────────────
/**
 * Un clic sur un bouton d'autorisation (Interactivity de Slack).
 *
 * Slack l'envoie en `application/x-www-form-urlencoded`, champ `payload`, sur
 * la même URL que les événements — la signature a déjà été vérifiée. La valeur
 * du bouton porte l'identifiant de la demande ; l'identité de qui clique vient
 * de Slack (`payload.user.id`), jamais du bouton.
 */
async function handleInteraction(raw: string): Promise<Response> {
  let p: any;
  try {
    p = JSON.parse(new URLSearchParams(raw).get("payload") ?? "{}");
  } catch {
    return jsonResponse({ ok: false }, { status: 400 });
  }
  if (p?.type !== "block_actions") return new Response("", { status: 200 });

  const action = Array.isArray(p.actions) ? p.actions[0] : null;
  if (!action || !String(action.action_id ?? "").startsWith("fos_")) return new Response("", { status: 200 });

  let v: { a?: string; d?: string } = {};
  try { v = JSON.parse(String(action.value ?? "{}")); } catch { /* valeur illisible */ }
  const decision = v.d === "approve" || v.d === "approve_all" || v.d === "reject" ? v.d : null;
  if (!v.a || !decision) return new Response("", { status: 200 });

  const admin = createServiceClient();
  const outcome = await decideApprovalFromChannel(admin, {
    approvalId: v.a, decision, provider: "slack", clickerRef: String(p.user?.id ?? ""),
  });

  // Le message d'origine est remplacé par le verdict : les boutons disparaissent,
  // pour qu'on ne puisse pas cliquer deux fois — ni qu'un tiers croie la
  // demande encore ouverte. Un refus d'autorisation (mauvaise personne) ne
  // remplace rien : il répond en éphémère, à la seule personne qui a cliqué.
  const responseUrl = String(p.response_url ?? "");
  if (responseUrl) {
    const denied = !outcome.ok && /Seule la personne|déjà été traitée|n'appartient pas|se valide dans/.test(outcome.message);
    await fetch(responseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(denied
        ? { response_type: "ephemeral", replace_original: false, text: outcome.message }
        : {
          replace_original: true,
          text: `${outcome.message} — par <@${String(p.user?.id ?? "")}>`,
        }),
    }).catch(() => {});
  }
  return new Response("", { status: 200 });
}

async function handleEvents(raw: string): Promise<Response> {
  let body: any;
  try { body = JSON.parse(raw); } catch { return jsonResponse({ ok: false }, { status: 400 }); }

  if (body.type === "url_verification") return jsonResponse({ challenge: body.challenge });
  if (body.type !== "event_callback" || !body.event) return jsonResponse({ ok: true });

  const ev = body.event;
  // Mentions, DMs, and — for agents set to listen to the whole thread
  // ("all" / "ambient") — plain channel messages. Ignore the bot's own
  // messages, edits, joins…
  const isMention = ev.type === "app_mention";
  const isDm = ev.type === "message" && ev.channel_type === "im";
  const isChannelMsg = ev.type === "message" && (ev.channel_type === "channel" || ev.channel_type === "group");
  if (!isMention && !isDm && !isChannelMsg) return jsonResponse({ ok: true });
  if (ev.bot_id || ev.subtype) return jsonResponse({ ok: true });

  const admin = createServiceClient();

  // Dedup — Slack redelivers the same event up to 3×.
  const eventId = String(body.event_id ?? `${ev.channel}:${ev.ts}`);
  const { error: dupErr } = await admin.from("internal_agent_channel_events").insert({ event_id: eventId });
  if (dupErr) return jsonResponse({ ok: true }); // already handled

  // Resolve the connected agent for this workspace. When several agents are
  // installed, route by the mentioned bot user id (<@BOTID> in the text).
  const teamId = String(body.team_id ?? ev.team ?? "");
  const mentioned = String(ev.text ?? "").match(/<@([A-Z0-9]+)>/)?.[1] ?? null;
  let q = admin.from("internal_agent_channels")
    .select("id, agent_id, workspace_id, project_id, bot_user_id, enabled, trigger")
    .eq("provider", "slack").eq("external_team_id", teamId).eq("enabled", true);
  const { data: channels } = await q;
  if (!channels || channels.length === 0) return jsonResponse({ ok: true });
  // A plain channel message: only agents listening to the whole thread take
  // it, and a message that mentions one of our bots is left to app_mention
  // (Slack sends both events for it).
  if (isChannelMsg) {
    if (mentioned && channels.some((c) => c.bot_user_id === mentioned)) return jsonResponse({ ok: true });
    if (!channels.some((c) => c.trigger === "all" || c.trigger === "ambient")) return jsonResponse({ ok: true });
  }
  const listening = channels.filter((c) => c.trigger === "all" || c.trigger === "ambient");
  const channel = isChannelMsg
    ? listening[0]
    : (mentioned && channels.find((c) => c.bot_user_id === mentioned)) || channels[0];
  if (ev.user && ev.user === channel.bot_user_id) return jsonResponse({ ok: true }); // self

  // Strip the leading bot mention from the text.
  const text = String(ev.text ?? "").replace(/<@[A-Z0-9]+>\s*/i, "").trim();
  if (!text) return jsonResponse({ ok: true });

  const slackChannel = String(ev.channel ?? "");

  // A meeting link addressed to the agent: it joins the meeting (now or at the
  // time given) and posts the minutes back in this thread.
  if (!isChannelMsg) {
    const thread = ev.thread_ts ? String(ev.thread_ts) : String(ev.ts ?? "");
    const ack = await joinFromChannel(admin as never, {
      agentId: channel.agent_id, channelId: channel.id, channelRef: slackChannel, threadRef: thread || null, text,
    });
    if (ack) {
      await postToChannel(admin as never, { channelId: channel.id, channelRef: slackChannel, threadRef: thread || null }, ack);
      return jsonResponse({ ok: true, meeting: true });
    }
  }

  // Mission intent: "mission: <brief>" (or "mission <brief>") creates a tracked
  // mission that runs in the background, shows in the Missions tab, and reports
  // back to THIS thread when done. Rooted at the request message so the ack +
  // final report stay grouped.
  const missionMatch = text.match(/^\s*mission\b[\s:–—-]*([\s\S]{5,})$/i);
  // (Seulement quand on s'adresse à lui : « mission : » dans une conversation
  // entre collègues n'est pas une commande.)
  if (missionMatch && !isChannelMsg) {
    await createMissionFromSlack(admin, channel, missionMatch[1].trim(), slackChannel, ev.thread_ts ? String(ev.thread_ts) : String(ev.ts ?? ""));
    return jsonResponse({ ok: true, mission: true });
  }
  // Only reply IN a thread when the mention itself was in a thread. A top-level
  // channel mention (no thread_ts) → reply straight in the channel.
  const threadTs = ev.thread_ts ? String(ev.thread_ts) : null;
  const convoKey = threadTs ?? "main"; // one running conversation per channel for top-level chat

  // Reuse one internal conversation per (slack channel, thread) so the agent
  // keeps context across turns.
  const title = `slack:${slackChannel}:${convoKey}`;
  let conversationId: string | null = null;
  const { data: existing } = await admin
    .from("internal_agent_conversations").select("id")
    .eq("agent_id", channel.agent_id).eq("title", title).maybeSingle();
  if (existing) {
    conversationId = existing.id;
    // Keep the binding current (e.g. if the channel/thread ref shifted).
    // L'auteur du fil est celui du tour : il ne change pas pendant qu'un tour
    // tourne (turn-principal.ts), sinon Bob validerait les actions d'Alice.
    await admin.from("internal_agent_conversations")
      .update(await bindingForUpdate(admin, existing.id, {
        channel_id: channel.id, external_channel_ref: slackChannel, external_thread_ref: threadTs,
        external_user_ref: ev.user ? String(ev.user) : null,
      }))
      .eq("id", conversationId);
  } else {
    const { data: created } = await admin.from("internal_agent_conversations").insert({
      agent_id: channel.agent_id, workspace_id: channel.workspace_id, project_id: channel.project_id,
      title, channel_id: channel.id, external_channel_ref: slackChannel, external_thread_ref: threadTs,
      external_user_ref: ev.user ? String(ev.user) : null,
    }).select("id").single();
    conversationId = created?.id ?? null;
  }
  if (!conversationId) return jsonResponse({ ok: true });

  await insertChannelMessage(admin, {
    conversation_id: conversationId, agent_id: channel.agent_id,
    content: `[<@${ev.user}> in Slack] ${text}`,
    author_ref: ev.user ? String(ev.user) : null,
  });

  // Ambient: the message stays in the agent's context, but it only answers
  // when it judges it useful (and within its hourly budget).
  if (isChannelMsg && channel.trigger === "ambient") {
    const speak = await ambientShouldReply(admin as never, { agentId: channel.agent_id, conversationId, text });
    if (!speak) return jsonResponse({ ok: true, ambient: "silent" });
  }

  // Fire the durable chat run (init + enqueue returns fast); the reply is posted
  // back to this Slack thread by internal-agent-run's finalizer.
  if (SUPABASE_URL && SERVICE_KEY) {
    fetch(`${FUNCTIONS_URL}/functions/v1/internal-agent-run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: channel.agent_id, mode: "chat", conversation_id: conversationId }),
    }).catch(() => {});
  }
  return jsonResponse({ ok: true });
}

export default defineHandler(async (req) => {
  const url = new URL(req.url);
  try {
    if (req.method === "GET") {
      if (url.searchParams.has("install")) return handleInstall(url);
      if (url.searchParams.has("code")) return await handleOAuthCallback(url);
      return jsonResponse({ ok: true, service: "slack-gateway" });
    }
    if (req.method === "POST") {
      const raw = await req.text();
      // URL-verification handshake: echo the challenge immediately, BEFORE the
      // signature check. It carries no data and Slack expects a fast response
      // during setup (also avoids a chicken-and-egg with the signing secret).
      try {
        const early = JSON.parse(raw);
        if (early?.type === "url_verification") return jsonResponse({ challenge: early.challenge });
      } catch { /* not JSON — fall through */ }
      const ok = await verifySlackSignature(
        raw, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature"),
      );
      if (!ok) return jsonResponse({ error: "bad signature" }, { status: 401 });
      // Les clics sur les boutons arrivent sur la même URL, encodés en
      // formulaire (payload=…) et non en JSON.
      if (raw.startsWith("payload=")) return await handleInteraction(raw);
      return await handleEvents(raw);
    }
    return jsonResponse({ error: "method not allowed" }, { status: 405 });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
});

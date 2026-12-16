// Une session de réunion de bout en bout, avec de faux transport, transcription,
// voix et modèle : l'annonce, répondre quand on l'interpelle, se taire sinon,
// confier un travail et revenir avec le résultat, se faire couper la parole,
// obéir à « sors », rendre le compte rendu.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MeetingSession, type MeetingReport, type SessionDeps } from "./session.ts";
import { meetingSettingsOf } from "./settings.ts";
import { memoryMeetingStore } from "./store.ts";
import type { MeetingTransport, TransportHandlers } from "./transport/types.ts";
import type { MeetingRow } from "./types.ts";
import type { SttEvents, SttFactory } from "./voice/stt.ts";
import type { Synthesizer } from "./voice/tts.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condition jamais remplie");
    await wait(10);
  }
}

function meeting(over: Partial<MeetingRow> = {}): MeetingRow {
  return {
    id: "m1", agent_id: "a1", workspace_id: "w1", project_id: "p1", platform: "meet", meeting_url: "https://meet.google.com/x",
    title: "Point hebdo", scheduled_at: null, external_event_uid: null, transport: "web", transport_ref: null, status: "scheduled",
    speaking_mode: "on_demand", confidentiality: "internal", invited_by: "u1", channel_id: null, external_channel_ref: null,
    external_thread_ref: null, conversation_id: null, muted: false, brief: null, live_summary: null, summary: null, error: null,
    started_at: null, ended_at: null, usage: null, ...over,
  };
}

function fakeTransport() {
  let h: TransportHandlers | null = null;
  const t = {
    played: 0, flushed: 0, left: 0, chats: [] as string[],
    get h() { return h!; },
    transport: {
      kind: "web", separateStreams: false, ref: null,
      async join(handlers: TransportHandlers) { h = handlers; },
      play(pcm: Int16Array) { t.played += pcm.length; },
      flush() { t.flushed++; },
      async sendChat(text: string) { t.chats.push(text); },
      async leave() { t.left++; },
    } as MeetingTransport,
  };
  return t;
}

function setup(o: { replies: string[]; mode?: "observer" | "on_demand" | "participant"; ttsMs?: number; delegate?: (task: string) => Promise<string> }) {
  const { store, state } = memoryMeetingStore();
  const tr = fakeTransport();
  let stt: SttEvents | null = null;
  const sttFactory: SttFactory = (events) => { stt = events; return { send() {}, close() {}, seconds: 12 }; };
  // 1 caractère = 10 ms de son, au plus ttsMs par phrase.
  const tts: Synthesizer = async function* (req) {
    const ms = Math.min(o.ttsMs ?? 200, req.text.length * 10);
    for (let sent = 0; sent < ms; sent += 100) {
      if (req.signal?.aborted) return;
      yield new Int16Array(1600);
      await wait(1);
    }
  };
  const prompts: string[] = [];
  const replies = [...o.replies];
  const tasks: string[] = [];
  const report: MeetingReport = { summary: "On a parlé du T3.", decisions: ["Livrer jeudi"], actions: [{ text: "Envoyer le devis", owner: "Marc", due: "vendredi" }], questions: [], memory: [] };
  const deps: SessionDeps = {
    store, stt: sttFactory, tts,
    async *reflex(messages) {
      prompts.push(messages[1].content);
      const text = replies.shift() ?? "SILENT";
      for (const piece of text.match(/.{1,7}/gs) ?? []) { yield piece; await wait(1); }
    },
    async updateNotes() { return "notes"; },
    async report() { return report; },
    delegate: async (task) => { tasks.push(task); return o.delegate ? o.delegate(task) : "1,2 M€"; },
    announceDelayMs: 0,
  };
  const session = new MeetingSession({
    meeting: meeting({ speaking_mode: o.mode ?? "on_demand" }),
    agent: { id: "a1", name: "Léa", persona: "analyste", soul: null, preferences: null },
    settings: meetingSettingsOf({}),
    voice: "elevenlabs",
    principalName: "Camille",
  }, deps, tr.transport);
  const say = (speaker: string, text: string) => {
    tr.h.onSpeaking({ ref: speaker, name: speaker, speaking: true });
    session.onAudio(new Int16Array(160));
    stt!.onFinal(text, 0, true);
    tr.h.onSpeaking({ ref: speaker, name: speaker, speaking: false });
  };
  return { session, tr, state, prompts, tasks, say, partial: (t: string) => stt!.onPartial(t, 1) };
}

describe("une session de réunion", () => {
  it("entre, s'annonce, répond quand on l'interpelle, se tait sinon, confie un travail et revient", async () => {
    const s = setup({
      replies: [
        "SAY: Oui, je regarde.\nTASK: Trouver le CA du T3",
        "SAY: Le CA du T3 est de 1,2 million.\nCHAT: CA T3 : 1,2 M€",
      ],
    });
    await s.session.start();
    s.tr.h.onParticipant({ ref: "Marc", name: "Marc", isHost: true, event: "join" });
    s.tr.h.onState("in_call");
    await until(() => s.tr.chats.length === 1);
    assert.match(s.tr.chats[0], /Bonjour, je suis Léa, agent IA.*compte rendu ira à Camille/);
    await until(() => !s.session.speaking);
    const afterAnnounce = s.tr.played;
    assert.ok(afterAnnounce > 0, "l'annonce est dite");

    s.say("Marc", "Bon, on avance sur le planning.");
    await wait(50);
    assert.equal(s.prompts.length, 0, "pas interpellé : le modèle n'est pas consulté");

    s.say("Marc", "Léa, tu as le chiffre d'affaires du T3 ?");
    await until(() => s.tasks.length === 1);
    assert.equal(s.tasks[0], "Trouver le CA du T3");
    assert.match(s.prompts[0], /Dernier énoncé, de Marc : « Léa, tu as le chiffre d'affaires du T3 \? »/);
    assert.match(s.prompts[0], /Il s'adresse à toi\./);
    await until(() => s.tr.chats.includes("CA T3 : 1,2 M€"));
    assert.match(s.prompts[1], /Résultat prêt pour la demande de Marc/);
    await until(() => !s.session.speaking);
    assert.ok(s.tr.played > afterAnnounce);

    const kinds = s.state.events.map((e) => e.kind);
    for (const k of ["state", "spoke", "delegated", "fact_ready", "chat_sent"]) assert.ok(kinds.includes(k), `événement ${k}`);
    const spoke = s.state.events.find((e) => e.kind === "spoke" && e.reason === "interpellé");
    assert.ok(spoke && spoke.latencyMs != null && spoke.latencyMs < 2000, "latence notée");
    const names = s.state.utterances.filter((u) => !u.byAgent).map((u) => u.speaker);
    assert.deepEqual([...new Set(names)], ["Marc"], "énoncés nommés d'après le locuteur annoncé");
    assert.ok(s.state.utterances.some((u) => u.byAgent && u.kind === "speech" && /1,2 million/.test(u.text)));
    await s.session.leave("fin du test");
  });

  it("se tait dès qu'on lui coupe la parole", async () => {
    const s = setup({ replies: ["SAY: Alors voilà une très longue explication qui va prendre du temps à dire en entier."], ttsMs: 3000 });
    await s.session.start();
    s.tr.h.onState("in_call");
    await until(() => s.tr.chats.length === 1);
    await until(() => !s.session.speaking, 5000);
    s.say("Marc", "Léa, explique-nous le contexte.");
    await until(() => s.session.speaking && s.tr.played > 0);
    await wait(150);
    s.partial("attends attends une seconde");
    await until(() => !s.session.speaking);
    assert.ok(s.tr.flushed >= 1, "le son en attente est coupé");
    assert.ok(s.state.events.some((e) => e.kind === "interrupted"));
    await wait(20);
    const cut = s.state.utterances.find((u) => u.byAgent && u.kind === "speech" && u.interrupted);
    assert.ok(cut, "ce qu'il a dit est noté comme coupé");
    await s.session.leave("fin du test");
  });

  it("répond par écrit dans le chat, en observateur ou micro coupé", async () => {
    const s = setup({ replies: ["SAY: Oui, c'est prêt.", "CHAT: Le lien est dans le drive."], mode: "observer" });
    await s.session.start();
    s.tr.h.onState("in_call");
    await until(() => s.tr.chats.length === 1);
    assert.equal(s.tr.played, 0, "en observateur, l'annonce n'est pas dite");
    s.say("Marc", "Léa, c'est prêt ?");
    await until(() => s.tr.chats.length === 2);
    assert.equal(s.tr.chats[1], "Oui, c'est prêt.");
    assert.equal(s.tr.played, 0);
    s.tr.h.onChat({ author: "Inès", authorRef: "i", text: "Tu as le lien ?", toAgent: true });
    await until(() => s.tr.chats.length === 3);
    assert.equal(s.tr.chats[2], "Le lien est dans le drive.");
    // Ses propres messages ne relancent rien.
    s.tr.h.onChat({ author: "Léa (IA)", authorRef: null, text: "Léa, réponds", toAgent: false });
    await wait(30);
    assert.equal(s.prompts.length, 2);
    await s.session.leave("fin du test");
  });

  it("obéit à « tais-toi » et à « sors », puis rend le compte rendu", async () => {
    const s = setup({ replies: ["SAY: Je note."] });
    await s.session.start();
    s.tr.h.onState("in_call");
    await until(() => s.tr.chats.length === 1);
    await until(() => !s.session.speaking);
    s.say("Marc", "Léa, tais-toi un moment.");
    await until(() => s.session.muted);
    assert.match(s.tr.chats.at(-1)!, /je me tais/);
    s.say("Marc", "Léa, tu notes la date de livraison ?");
    await until(() => s.tr.chats.includes("Je note."));
    s.say("Inès", "On livre jeudi alors.");
    s.say("Marc", "Merci Léa, tu peux sortir.");
    await until(() => s.session.finished, 5000);
    assert.equal(s.tr.left, 1);
    assert.equal(s.session.status, "ended");
    const last = s.state.patches.find((p) => p.status === "ended") as Record<string, unknown>;
    assert.ok(last.ended_at && (last.usage as Record<string, unknown>).stt_seconds === 12);
    assert.ok(s.state.patches.some((p) => p.summary === "On a parlé du T3."));
    assert.deepEqual(s.state.outputs.map((o) => `${o.kind}:${o.text}`), ["decision:Livrer jeudi", "action:Envoyer le devis"]);
  });

  it("un travail en fond qui échoue est dit dans le chat", async () => {
    const s = setup({ replies: ["SAY: Je m'en occupe.\nTASK: Préparer le devis"], delegate: async () => { throw new Error("quota du modèle atteint"); } });
    await s.session.start();
    s.tr.h.onState("in_call");
    await until(() => s.tr.chats.length === 1);
    s.say("Marc", "Léa, prépare le devis.");
    await until(() => s.tr.chats.some((c) => /Je n'ai pas pu terminer « Préparer le devis » : quota du modèle atteint/.test(c)));
    await s.session.leave("fin du test");
  });
});

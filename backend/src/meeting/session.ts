// Une session de réunion : l'agent présent dans UNE réunion, du début à la fin.
//
//   transport ──audio──► transcription (Deepgram, un flux par source)
//       │                    │ fin d'énoncé
//       │                    ▼
//       │      énoncé nommé (participant, locuteur annoncé, ou diarisation)
//       │                    │
//       │        ordre (« Léa, sors ») ─► appliqué
//       │                    │
//       │        politique de parole (floor.ts) ─► consulter ?
//       │                    │
//       │        réflexe (modèle rapide, en flux) : SAY / CHAT / TASK / SILENT
//       │           │ SAY : phrase par phrase → synthèse → transport.play (au rythme réel)
//       │           │ CHAT : transport.sendChat
//       │           │ TASK : le harnais travaille en fond → « fait prêt » → réflexe
//       ◄───────────┘
//
// Quelqu'un parle pendant que l'agent parle : la voix s'arrête aussitôt
// (interruption), ce qui a été dit est noté comme coupé. Tout est tracé
// (énoncés, décisions et leur raison, latences) ; à la fin, le compte rendu.

import { frames, RATE } from "./audio.ts";
import { Floor, type FloorVerdict } from "./floor.ts";
import type { ChatMsg } from "./llm.ts";
import { reflexSystem, reflexUser, transcriptLines } from "./prompts.ts";
import { ReflexParser, type ReflexEvent } from "./reflex.ts";
import type { MeetingSettings } from "./settings.ts";
import type { MeetingStore } from "./store.ts";
import { commandIn, fold, isAddressed, isQuestion, isRoundTable, namesOf } from "./text.ts";
import type { ChatIn, MeetingTransport, TransportState } from "./transport/types.ts";
import type { MeetingRow, MeetingStatus, Participant, SpeakingMode, Utterance, VoiceProvider } from "./types.ts";
import type { SttFactory, SttStream } from "./voice/stt.ts";
import type { Synthesizer } from "./voice/tts.ts";

export interface MeetingReport {
  summary: string;
  decisions: string[];
  actions: Array<{ text: string; owner: string | null; due: string | null }>;
  questions: string[];
  memory: string[];
}

export interface SessionDeps {
  store: MeetingStore;
  stt: SttFactory;
  tts: Synthesizer;
  /** Le modèle rapide, en flux. */
  reflex(messages: ChatMsg[], signal: AbortSignal): AsyncGenerator<string>;
  /** Le résumé courant, mis à jour. */
  updateNotes(previous: string | null, transcript: string): Promise<string>;
  /** Le compte rendu final. */
  report(title: string | null, transcript: string, liveSummary: string | null): Promise<MeetingReport | null>;
  /** Confier un travail au harnais ; rend sa réponse. */
  delegate(task: string, asker: string): Promise<string>;
  /** Après la réunion : mémoire, canal lié, actions au suivi. */
  afterMeeting?(report: MeetingReport | null, session: MeetingSession): Promise<void>;
  now?(): number;
  log?(message: string): void;
  /** Le délai avant l'annonce d'entrée (le temps que la plateforme branche le son). */
  announceDelayMs?: number;
}

export interface SessionConfig {
  meeting: MeetingRow;
  agent: { id: string; name: string; persona: string | null; soul: string | null; preferences: string | null };
  settings: MeetingSettings;
  /** Le fournisseur de voix utilisable ; null : l'agent n'écrit que dans le chat. */
  voice: VoiceProvider | null;
  /** Le nom de la personne qui a invité l'agent (le principal). */
  principalName: string;
}

/** Ce que la voix garde d'avance sur le temps réel. */
const LEAD_MS = 300;
/** Les trames envoyées au transport : 100 ms. */
const PLAY_SAMPLES = RATE / 10;
const NOTES_EVERY_MS = 2 * 60_000;
const ALONE_MS = 3 * 60_000;
/** Une demande restée en attente pendant que l'agent parlait : trop vieille, on l'oublie. */
const PENDING_MAX_MS = 20_000;
const MAX_TRANSCRIPT = 3000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); signal?.removeEventListener("abort", done); resolve(); }
    signal?.addEventListener("abort", done, { once: true });
  });
}

const words = (s: string) => fold(s).replace(/\?/g, "").split(" ").filter(Boolean);

/** Un tour de parole de l'agent : des phrases synthétisées et jouées au rythme réel. */
class SpeechTurn {
  readonly abort = new AbortController();
  /** Les phrases dont le son a commencé à partir. */
  readonly spoken: string[] = [];
  readonly done: Promise<void>;
  interrupted = false;
  private queue: string[] = [];
  private closed = false;
  private wake: (() => void) | null = null;

  constructor(private o: {
    transport: MeetingTransport;
    tts: Synthesizer;
    provider: VoiceProvider;
    voiceId: string;
    language: string;
    maxMs: number;
    now: () => number;
    onFirstAudio: () => void;
    onChars: (n: number) => void;
    log: (m: string) => void;
  }) {
    this.done = this.run();
  }

  get text(): string { return [...this.spoken, ...this.queue].join(" "); }

  add(sentence: string) {
    if (this.closed) return;
    this.queue.push(sentence);
    this.wake?.();
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  interrupt() {
    if (this.abort.signal.aborted) return;
    this.interrupted = true;
    this.abort.abort();
    this.closed = true;
    this.wake?.();
    this.o.transport.flush();
  }

  private async run() {
    const signal = this.abort.signal;
    let playhead = 0;
    let spokenMs = 0;
    let first = true;
    for (;;) {
      if (signal.aborted) break;
      const sentence = this.queue.shift();
      if (sentence === undefined) {
        if (this.closed) break;
        await new Promise<void>((r) => { this.wake = r; });
        this.wake = null;
        continue;
      }
      // Le plafond d'un tour : on s'arrête à une fin de phrase.
      if (spokenMs >= this.o.maxMs) break;
      this.o.onChars(sentence.length);
      let started = false;
      try {
        for await (const pcm of this.o.tts({ text: sentence, provider: this.o.provider, voiceId: this.o.voiceId, language: this.o.language, signal })) {
          for (const chunk of frames(pcm, PLAY_SAMPLES)) {
            if (signal.aborted) break;
            const now = this.o.now();
            playhead = Math.max(playhead, now);
            const ahead = playhead - now;
            if (ahead > LEAD_MS) await sleep(ahead - LEAD_MS, signal);
            if (signal.aborted) break;
            if (!started) { started = true; this.spoken.push(sentence); }
            if (first) { first = false; this.o.onFirstAudio(); }
            this.o.transport.play(chunk);
            const ms = (chunk.length / RATE) * 1000;
            playhead += ms;
            spokenMs += ms;
          }
          if (signal.aborted) break;
        }
      } catch (err) {
        if (!signal.aborted) this.o.log(`synthèse : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // Le son déjà envoyé finit de se jouer.
    if (!signal.aborted) await sleep(playhead - this.o.now(), signal);
  }
}

interface StreamState {
  stt: SttStream;
  /** Le participant de ce flux (flux séparés) ; null : la réunion mêlée. */
  ref: string | null;
  parts: string[];
  diar: number | null;
  startedAt: number | null;
}

export class MeetingSession {
  readonly meetingId: string;
  status: MeetingStatus;
  readonly botName: string;
  readonly transcript: Utterance[] = [];
  readonly participants = new Map<string, Participant>();
  liveSummary: string | null;
  brief: string | null;
  mode: SpeakingMode;
  muted: boolean;
  finished = false;
  onDone: (() => void) | null = null;

  private readonly createdAt: number;
  private startedAt: number | null = null;
  private readonly names: string[];
  private readonly floor: Floor;
  private readonly facts: string[] = [];
  private readonly whispers: string[] = [];
  private readonly streams = new Map<string, StreamState>();
  private readonly diarNames = new Map<number, string>();
  private readonly speakers = new Map<string, { name: string; since: number; until: number | null }>();
  private turn: SpeechTurn | null = null;
  private reflexRunning = false;
  private reflexAbort: AbortController | null = null;
  private pending: { u: Utterance; v: FloorVerdict; endedAt: number } | null = null;
  private timers: NodeJS.Timeout[] = [];
  private notesAt = 0;
  private participantsKnown = false;
  private aloneSince: number | null = null;
  private usage = { ttsChars: 0, reflexCalls: 0, delegations: 0, spokenTurns: 0, chatMessages: 0 };

  constructor(readonly cfg: SessionConfig, private deps: SessionDeps, readonly transport: MeetingTransport) {
    this.meetingId = cfg.meeting.id;
    this.status = cfg.meeting.status;
    this.mode = cfg.meeting.speaking_mode ?? cfg.settings.speakingMode;
    this.muted = !!cfg.meeting.muted;
    this.liveSummary = cfg.meeting.live_summary;
    this.brief = cfg.meeting.brief;
    this.createdAt = this.now();
    this.botName = `${cfg.agent.name} (IA)`;
    this.names = namesOf(cfg.agent.name, cfg.settings.aliases);
    this.floor = new Floor({
      mode: () => this.mode,
      muted: () => this.muted || !this.cfg.voice,
      proactivePer10Min: cfg.settings.proactivePer10Min,
      now: () => this.now(),
    });
  }

  private now() { return this.deps.now?.() ?? Date.now(); }
  private log(m: string) { (this.deps.log ?? ((x) => console.warn(`[meeting ${this.meetingId.slice(0, 8)}] ${x}`)))(m); }
  private event(kind: string, reason?: string | null, detail?: Record<string, unknown>, latencyMs?: number | null) {
    void this.deps.store.addEvent(this.meetingId, kind, reason, detail, latencyMs);
  }

  /** L'agent peut-il parler à voix haute en ce moment ? */
  canSpeak(): boolean {
    return !!this.cfg.voice && !this.muted && this.mode !== "observer";
  }

  get speaking(): boolean { return !!this.turn; }

  // ── Le cycle de vie ───────────────────────────────────────────────────────

  async start(): Promise<void> {
    this.setStatus("joining");
    this.timer(setTimeout(() => void this.leave("durée maximale atteinte"), this.cfg.settings.maxMinutes * 60_000));
    try {
      await this.transport.join({
        onState: (s, d) => this.onState(s, d),
        onAudio: (pcm, source) => this.onAudio(pcm, source),
        onChat: (m) => this.onChat(m),
        onParticipant: (p) => this.onParticipant(p),
        onSpeaking: (p) => this.onSpeaking(p),
      });
      if (this.transport.ref) void this.write({ transport_ref: this.transport.ref });
    } catch (err) {
      await this.finish("failed", err instanceof Error ? err.message : String(err));
    }
  }

  private setStatus(s: MeetingStatus, detail?: string) {
    if (this.status === s) return;
    this.status = s;
    const patch: Record<string, unknown> = { status: s };
    if (s === "in_call" && !this.startedAt) { this.startedAt = this.now(); patch.started_at = new Date(this.startedAt).toISOString(); }
    void this.write(patch);
    this.event("state", detail ?? null, { status: s });
  }

  private onState(s: TransportState, detail?: string) {
    if (this.finished) return;
    if (s === "ended" || s === "failed") { void this.finish(s, detail); return; }
    const first = s === "in_call" && !this.startedAt;
    this.setStatus(s, detail);
    if (first) {
      this.timer(setInterval(() => void this.refreshNotes(), NOTES_EVERY_MS));
      this.timer(setInterval(() => this.checkAlone(), 15_000));
      // Le temps que la plateforme branche le son de l'agent.
      this.timer(setTimeout(() => void this.announce(), this.deps.announceDelayMs ?? 1500));
    }
  }

  private writes: Promise<void> = Promise.resolve();

  /**
   * Une écriture sur la ligne de la réunion, après les précédentes : deux
   * écritures lancées coup sur coup (« leaving » puis « ended ») arriveraient
   * sinon dans le désordre, et la réunion resterait « en train de sortir ».
   */
  private write(patch: Record<string, unknown>): Promise<void> {
    const next = this.writes.then(() => this.deps.store.updateMeeting(this.meetingId, patch));
    this.writes = next.catch((err) => this.log(`écriture : ${err instanceof Error ? err.message : String(err)}`));
    return this.writes;
  }

  /** Les minuteries de la session ne retiennent pas le processus (arrêt, tests). */
  private timer(t: NodeJS.Timeout) {
    t.unref?.();
    this.timers.push(t);
  }

  private async announce() {
    if (this.finished) return;
    const s = this.cfg.settings;
    const name = this.cfg.agent.name;
    const first = name.split(/\s+/)[0] || name;
    const text = s.announce || (this.mode === "observer" || !this.cfg.voice
      ? `Bonjour, je suis ${name}, agent IA de l'équipe. J'écoute et je prends des notes ; écrivez-moi ici si vous avez besoin de moi.`
      : `Bonjour, je suis ${name}, agent IA de l'équipe. Je prends des notes ; dites « ${first} » si vous voulez mon avis, ou « ${first}, sors » pour que je parte.`);
    if (this.canSpeak()) this.speakText(text, "annonce d'entrée", this.now());
    await this.writeChat(`${text} Le compte rendu ira à ${this.cfg.principalName} après la réunion ; l'audio n'est pas enregistré.`, false);
  }

  /** Quitter la réunion (ordre, durée, salle vide, arrêt depuis l'app). */
  async leave(reason: string): Promise<void> {
    if (this.finished) return;
    this.setStatus("leaving", reason);
    try { await this.transport.leave(); } catch (err) { this.log(`départ : ${err instanceof Error ? err.message : String(err)}`); }
    await this.finish("ended", reason);
  }

  async finish(final: "ended" | "failed", reason?: string): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    this.timers = [];
    this.turn?.interrupt();
    this.reflexAbort?.abort();
    let sttSeconds = 0;
    for (const st of this.streams.values()) { sttSeconds += st.stt.seconds; st.stt.close(); }
    this.streams.clear();
    if (final === "failed") {
      try { await this.transport.leave(); } catch { /* déjà sorti */ }
    }
    const ended = this.now();
    const usage = {
      minutes: this.startedAt ? Math.round((ended - this.startedAt) / 6000) / 10 : 0,
      stt_seconds: Math.round(sttSeconds),
      tts_chars: this.usage.ttsChars,
      reflex_calls: this.usage.reflexCalls,
      delegations: this.usage.delegations,
      spoken_turns: this.usage.spokenTurns,
      chat_messages: this.usage.chatMessages,
      voice: this.cfg.voice,
    };
    this.status = final;
    await this.write({
      status: final, ended_at: new Date(ended).toISOString(), usage,
      ...(final === "failed" ? { error: (reason ?? "échec").slice(0, 500) } : {}),
    });
    this.event("state", reason ?? null, { status: final });

    // Le compte rendu, s'il y a eu une vraie réunion.
    let report: MeetingReport | null = null;
    const heard = this.transcript.filter((u) => !u.byAgent && u.kind !== "whisper").length;
    if (heard >= 2) {
      try {
        report = await this.deps.report(this.cfg.meeting.title, transcriptLines(this.transcript, this.cfg.agent.name, 60_000), this.liveSummary);
      } catch (err) {
        this.log(`compte rendu : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (report) {
      await this.write({ summary: report.summary });
      await this.deps.store.addOutputs(this.meetingId, [
        ...report.decisions.map((text) => ({ kind: "decision" as const, text })),
        ...report.actions.map((a) => ({ kind: "action" as const, text: a.text, owner_name: a.owner, due_hint: a.due })),
        ...report.questions.map((text) => ({ kind: "question" as const, text })),
      ]);
    }
    try { await this.deps.afterMeeting?.(report, this); } catch (err) { this.log(`après la réunion : ${err instanceof Error ? err.message : String(err)}`); }
    this.onDone?.();
  }

  // ── Ce qui arrive de la réunion ───────────────────────────────────────────

  private streamFor(source: string | undefined): StreamState {
    const key = source ?? "_mixed";
    let st = this.streams.get(key);
    if (st) return st;
    const state: StreamState = { stt: null as unknown as SttStream, ref: source ?? null, parts: [], diar: null, startedAt: null };
    state.stt = this.deps.stt({
      onPartial: (text) => this.onPartial(state, text),
      onFinal: (text, speaker, end) => {
        if (state.startedAt == null) state.startedAt = this.now();
        if (speaker != null) state.diar = speaker;
        state.parts.push(text);
        if (end) this.endUtterance(state);
      },
      onUtteranceEnd: () => this.endUtterance(state),
      onSpeechStarted: () => { if (state.startedAt == null) state.startedAt = this.now(); },
      onError: (m) => this.log(m),
    }, {
      diarize: !this.transport.separateStreams,
      keyterms: [this.cfg.agent.name, ...this.cfg.settings.aliases],
      language: this.cfg.settings.multilingual ? "multi" : this.cfg.settings.language,
    });
    this.streams.set(key, state);
    st = state;
    return st;
  }

  onAudio(pcm: Int16Array, source?: string): void {
    if (this.finished || !pcm.length) return;
    this.streamFor(source).stt.send(pcm);
  }

  /** Ce que l'agent est en train de dire, entendu en retour (écho) : à ignorer. */
  private isEcho(text: string): boolean {
    if (!this.turn) return false;
    const said = new Set(words(this.turn.text));
    const heard = words(text);
    if (!heard.length) return true;
    return heard.filter((w) => said.has(w)).length / heard.length >= 0.8;
  }

  private onPartial(state: StreamState, text: string) {
    if (state.startedAt == null) state.startedAt = this.now();
    // Quelqu'un parle pendant que l'agent parle (ou s'apprête à parler) : il se tait.
    if (this.turn && words(text).length >= 3 && !this.isEcho(text)) {
      this.turn.interrupt();
      this.event("interrupted", "quelqu'un a pris la parole", { heard: text.slice(0, 200) });
    }
  }

  private nameFor(state: StreamState): { name: string; ref: string | null } {
    if (state.ref) return { name: this.participants.get(state.ref)?.name ?? "Participant", ref: state.ref };
    // Le locuteur annoncé par la plateforme pendant l'énoncé.
    const from = (state.startedAt ?? this.now()) - 500;
    let best: { ref: string; name: string; since: number } | null = null;
    for (const [ref, s] of this.speakers) {
      if ((s.until == null || s.until >= from) && (!best || s.since > best.since)) best = { ref, name: s.name, since: s.since };
    }
    if (best) {
      if (state.diar != null) this.diarNames.set(state.diar, best.name);
      return { name: best.name, ref: best.ref };
    }
    if (state.diar != null) return { name: this.diarNames.get(state.diar) ?? `Intervenant ${state.diar + 1}`, ref: `diar:${state.diar}` };
    return { name: "Participant", ref: null };
  }

  private endUtterance(state: StreamState) {
    const text = state.parts.join(" ").replace(/\s+/g, " ").trim();
    const startedAt = state.startedAt ?? this.now();
    state.parts = [];
    state.startedAt = null;
    if (!text || this.finished) return;
    if (this.isEcho(text)) return;
    const who = this.nameFor(state);
    const u: Utterance = { at: startedAt, speaker: who.name, ref: who.ref, text, byAgent: false, kind: "speech" };
    this.remember(u);
    this.handle(u, this.now());
  }

  onChat(m: ChatIn): void {
    if (this.finished || !m.text.trim()) return;
    if (m.author === this.botName) return;
    const u: Utterance = { at: this.now(), speaker: m.author || "Participant", ref: m.authorRef, text: m.text.trim(), byAgent: false, kind: "chat" };
    this.remember(u);
    this.handle(u, this.now(), m.toAgent);
  }

  onParticipant(p: { ref: string; name: string; isHost: boolean; event: "join" | "leave" }): void {
    if (this.finished) return;
    const isAgent = p.name === this.botName;
    if (p.event === "join") {
      this.participantsKnown = true;
      this.participants.set(p.ref, { ref: p.ref, name: p.name, isHost: p.isHost, isAgent, present: true });
      void this.deps.store.joinParticipant(this.meetingId, { ref: p.ref, name: p.name, isHost: p.isHost, isAgent });
    } else {
      const known = this.participants.get(p.ref);
      if (known) known.present = false;
      this.speakers.delete(p.ref);
      void this.deps.store.leaveParticipant(this.meetingId, p.ref);
    }
  }

  onSpeaking(p: { ref: string; name: string; speaking: boolean }): void {
    if (p.name === this.botName) return;
    const now = this.now();
    if (p.speaking) this.speakers.set(p.ref, { name: p.name, since: now, until: null });
    else {
      const s = this.speakers.get(p.ref);
      if (s) s.until = now;
    }
  }

  private checkAlone() {
    if (!this.participantsKnown || this.finished) return;
    const humans = [...this.participants.values()].filter((p) => p.present && !p.isAgent).length;
    if (humans > 0) { this.aloneSince = null; return; }
    this.aloneSince ??= this.now();
    if (this.now() - this.aloneSince >= ALONE_MS) void this.leave("plus personne dans la réunion");
  }

  private remember(u: Utterance) {
    this.transcript.push(u);
    if (this.transcript.length > MAX_TRANSCRIPT) this.transcript.splice(0, this.transcript.length - MAX_TRANSCRIPT);
    void this.deps.store.addUtterance(this.meetingId, u, u.at - (this.startedAt ?? this.createdAt));
  }

  // ── Décider ───────────────────────────────────────────────────────────────

  private handle(u: Utterance, endedAt: number, toAgent = false) {
    const command = commandIn(u.text, this.names);
    if (command) { void this.obey(command, u); return; }
    const verdict = this.floor.decide({
      kind: u.kind === "chat" ? "chat" : "speech",
      addressed: toAgent || isAddressed(u.text, this.names),
      question: isQuestion(u.text),
      roundTable: isRoundTable(u.text),
    });
    if (verdict.consult) void this.consult(u, verdict, endedAt);
  }

  private async obey(command: "leave" | "mute" | "unmute", u: Utterance) {
    this.event(command === "leave" ? "state" : command === "mute" ? "muted" : "unmuted", `demandé par ${u.speaker}`);
    if (command === "mute") { this.setMuted(true); await this.writeChat("D'accord, je me tais. Écrivez-moi ici si besoin."); return; }
    if (command === "unmute") {
      this.setMuted(false);
      if (this.canSpeak()) this.speakText("D'accord.", "reprise de la parole", this.now());
      return;
    }
    if (this.canSpeak()) {
      this.speakText("D'accord, je vous laisse. Le compte rendu suit.", "départ demandé", this.now());
      await this.turn?.done;
    }
    await this.leave(`départ demandé par ${u.speaker}`);
  }

  private async consult(u: Utterance, v: FloorVerdict, endedAt: number): Promise<void> {
    if (this.finished) return;
    if (this.reflexRunning) { this.pending = { u, v, endedAt }; return; }
    this.reflexRunning = true;
    const ctl = new AbortController();
    this.reflexAbort = ctl;
    const voice = v.reply === "voice" && this.canSpeak();
    const parser = new ReflexParser(voice ? "say" : "chat");
    const recent = this.transcript.filter((x) => x.at >= this.now() - 5 * 60_000).slice(-40);
    const messages: ChatMsg[] = [
      { role: "system", content: this.system() },
      {
        role: "user",
        content: reflexUser({
          title: this.cfg.meeting.title,
          brief: this.brief,
          liveSummary: this.liveSummary,
          facts: this.facts.slice(-6),
          whispers: this.whispers.slice(-6),
          transcript: transcriptLines(recent, this.cfg.agent.name),
          last: { speaker: u.speaker, text: u.text, kind: u.kind === "chat" ? "chat" : "speech" },
          addressed: !v.proactive,
          reply: voice ? "voice" : "chat",
          proactive: v.proactive,
        }),
      },
    ];
    let turn: SpeechTurn | null = null;
    const sayAsChat: string[] = [];
    const chat: string[] = [];
    const tasks: string[] = [];
    const take = (e: ReflexEvent) => {
      if (e.type === "say") {
        if (voice && this.canSpeak()) {
          turn ??= this.startTurn(endedAt, v.reason);
          turn.add(e.sentence);
        } else sayAsChat.push(e.sentence);
      } else if (e.type === "chat") chat.push(e.text);
      else if (e.type === "task") tasks.push(e.text);
    };
    this.usage.reflexCalls++;
    try {
      for await (const delta of this.deps.reflex(messages, ctl.signal)) for (const e of parser.push(delta)) take(e);
      for (const e of parser.end()) take(e);
    } catch (err) {
      if (!ctl.signal.aborted) {
        this.log(`réflexe : ${err instanceof Error ? err.message : String(err)}`);
        this.event("error", "le modèle n'a pas répondu", { error: String(err instanceof Error ? err.message : err).slice(0, 300) });
      }
    }
    (turn as SpeechTurn | null)?.close();
    const written = [sayAsChat.join(" "), ...chat].filter(Boolean).join("\n");
    if (written) await this.writeChat(written);
    for (const t of tasks) this.delegate(t, u.speaker);
    const acted = !!turn || !!written;
    if (!acted && !tasks.length) this.event("silent", v.reason, { heard: u.text.slice(0, 200) }, this.now() - endedAt);
    if (v.proactive && acted) this.floor.noteProactive();
    if (turn) await (turn as SpeechTurn).done;
    this.reflexRunning = false;
    this.reflexAbort = null;
    const next = this.pending;
    this.pending = null;
    if (next && this.now() - next.endedAt < PENDING_MAX_MS) await this.consult(next.u, next.v, next.endedAt);
  }

  private system(): string {
    const a = this.cfg.agent;
    return reflexSystem(
      { name: a.name, persona: a.persona, soul: a.soul, preferences: a.preferences, language: this.cfg.settings.language },
      { platform: this.cfg.meeting.platform, mode: this.mode, principal: this.cfg.principalName, external: this.cfg.meeting.confidentiality === "external" },
    );
  }

  // ── Agir ──────────────────────────────────────────────────────────────────

  private startTurn(endedAt: number, reason: string): SpeechTurn {
    // Un seul tour à la fois : le nouveau remplace celui qui parlait.
    this.turn?.interrupt();
    const turn = new SpeechTurn({
      transport: this.transport,
      tts: this.deps.tts,
      provider: this.cfg.voice!,
      voiceId: this.cfg.settings.voiceId,
      language: this.cfg.settings.language,
      maxMs: this.cfg.settings.maxTurnSeconds * 1000,
      now: () => this.now(),
      onFirstAudio: () => this.event("spoke", reason, {}, this.now() - endedAt),
      onChars: (n) => { this.usage.ttsChars += n; },
      log: (m) => this.log(m),
    });
    this.turn = turn;
    this.usage.spokenTurns++;
    void turn.done.then(() => {
      if (this.turn === turn) this.turn = null;
      const said = turn.interrupted ? turn.spoken.join(" ") : turn.text;
      if (!said.trim()) return;
      this.remember({ at: this.now(), speaker: this.cfg.agent.name, ref: null, text: said, byAgent: true, kind: "speech", interrupted: turn.interrupted });
    });
    return turn;
  }

  /** Dire un texte tout fait (annonce, accusé de réception, « dis ceci » depuis l'app). */
  speakText(text: string, reason: string, endedAt: number): void {
    if (!this.cfg.voice) return;
    const turn = this.startTurn(endedAt, reason);
    const parser = new ReflexParser("say");
    for (const e of [...parser.push(text), ...parser.end()]) if (e.type === "say") turn.add(e.sentence);
    turn.close();
  }

  async writeChat(text: string, remember = true): Promise<void> {
    const body = text.trim().slice(0, 2000);
    if (!body || this.finished) return;
    try {
      await this.transport.sendChat(body);
      this.usage.chatMessages++;
      this.event("chat_sent", null, { length: body.length });
      if (remember) this.remember({ at: this.now(), speaker: this.cfg.agent.name, ref: null, text: body, byAgent: true, kind: "chat" });
    } catch (err) {
      this.log(`chat : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private delegate(task: string, asker: string) {
    this.usage.delegations++;
    this.event("delegated", null, { task: task.slice(0, 500), asker });
    this.deps.delegate(task, asker).then((answer) => {
      if (this.finished) return;
      const text = answer.trim();
      if (!text) return;
      this.facts.push(`${task} : ${text.slice(0, 800)}`);
      this.event("fact_ready", null, { task: task.slice(0, 300), answer: text.slice(0, 500) });
      // Le réflexe décide comment le dire : quelques mots à l'oral, le détail par écrit.
      const u: Utterance = {
        at: this.now(), speaker: "ton poste de travail", ref: null, kind: "chat", byAgent: false,
        text: `Résultat prêt pour la demande de ${asker} (« ${task} ») : ${text.slice(0, 1500)}`,
      };
      void this.consult(u, { consult: true, reason: "résultat prêt", proactive: false, reply: this.canSpeak() ? "voice" : "chat" }, this.now());
    }).catch((err) => {
      if (this.finished) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.event("error", "travail en fond échoué", { task: task.slice(0, 300), error: msg.slice(0, 300) });
      void this.writeChat(`Je n'ai pas pu terminer « ${task.slice(0, 120)} » : ${msg.slice(0, 200)}`);
    });
  }

  private async refreshNotes() {
    const fresh = this.transcript.filter((u) => u.at > this.notesAt && u.kind !== "whisper");
    if (fresh.length < 4 || this.finished) return;
    const since = this.now();
    try {
      const next = (await this.deps.updateNotes(this.liveSummary, transcriptLines(fresh, this.cfg.agent.name, 12_000))).trim();
      if (!next || this.finished) return;
      this.liveSummary = next;
      this.notesAt = since;
      await this.write({ live_summary: next });
    } catch (err) {
      this.log(`notes : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ── Les commandes de l'application ────────────────────────────────────────

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.turn?.interrupt();
    void this.write({ muted });
  }

  /** Une consigne privée de la personne qui a invité l'agent. */
  whisper(text: string, by: string) {
    const t = text.trim().slice(0, 1000);
    if (!t) return;
    this.whispers.push(t);
    this.remember({ at: this.now(), speaker: by, ref: null, text: t, byAgent: false, kind: "whisper" });
    this.event("whisper", null, { by });
  }

  setMode(mode: SpeakingMode) {
    this.mode = mode;
    if (mode === "observer") this.turn?.interrupt();
    void this.write({ speaking_mode: mode });
  }
}

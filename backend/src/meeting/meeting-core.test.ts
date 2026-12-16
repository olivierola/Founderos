// Les briques pures des réunions : reconnaître qu'on s'adresse à l'agent, la
// politique de parole, l'audio, les réglages, la lecture du réflexe, les
// messages de Deepgram.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bufferToInt16, concat, frames, int16ToBuffer, PcmAccumulator, resample, rms, wav } from "./audio.ts";
import { Floor, PROACTIVE_COOLDOWN_MS } from "./floor.ts";
import { parseReflex, ReflexParser, type ReflexEvent } from "./reflex.ts";
import { meetingLinkIn, meetingSettingsOf, normalizeMeetingUrl, platformOf } from "./settings.ts";
import { commandIn, fold, isAddressed, isQuestion, isRoundTable, namesOf, speakable, splitSentences } from "./text.ts";
import { deepgramParams, dispatchDeepgram, majoritySpeaker, type SttEvents } from "./voice/stt.ts";
import { usableProvider, voiceFor } from "./voice/tts.ts";
import { preferencesDigest, reflexSystem, transcriptLines } from "./prompts.ts";

describe("reconnaître qu'on s'adresse à l'agent", () => {
  const names = namesOf("Léa Martin", ["Lea"]);

  it("le nom, le prénom, les alias, sans accents ni ponctuation", () => {
    assert.deepEqual(names, ["lea martin", "lea"]);
    assert.equal(fold("  Léa, TU   as vu ?"), "lea tu as vu ?");
    assert.ok(isAddressed("Léa, tu as les chiffres ?", names));
    assert.ok(isAddressed("et toi lea qu'en penses-tu", names));
    assert.ok(isAddressed("Merci Léa Martin.", names));
    assert.ok(!isAddressed("Le plan est clair pour tout le monde ?", names));
    assert.ok(!isAddressed("Il faut relancer Léopold demain", names));
  });

  it("un nom long tolère une faute de transcription, un nom court non", () => {
    const b = namesOf("Bérénice");
    assert.ok(isAddressed("Bérénise, tu confirmes ?", b));
    assert.ok(!isAddressed("Bérénisse, tu confirmes ?", b));
    assert.ok(!isAddressed("Lia, tu confirmes ?", namesOf("Léa")));
    assert.ok(!isAddressed("Les chiffres sont là", namesOf("Léa")));
  });

  it("« l'IA » n'est une adresse qu'avec une deuxième personne", () => {
    assert.ok(isAddressed("L'IA, tu peux nous résumer ?", names));
    assert.ok(!isAddressed("L'IA va changer notre métier", names));
  });

  it("questions, tours de table, ordres", () => {
    assert.ok(isQuestion("On part sur jeudi ?"));
    assert.ok(isQuestion("Est-ce que le devis est parti"));
    assert.ok(isQuestion("What do we ship first"));
    assert.ok(!isQuestion("On part sur jeudi."));
    assert.ok(isRoundTable("Bon, on fait un tour de table"));
    assert.ok(isRoundTable("Des avis là-dessus ?"));
    assert.equal(commandIn("Léa, tais-toi s'il te plaît", names), "mute");
    assert.equal(commandIn("Léa tu peux parler maintenant", names), "unmute");
    assert.equal(commandIn("Merci Léa, tu peux partir", names), "leave");
    assert.equal(commandIn("Tais-toi Marc", names), null);
  });

  it("découper en phrases et rendre un texte disable à voix haute", () => {
    assert.deepEqual(splitSentences("Bonjour. Je regarde ça"), { sentences: ["Bonjour."], rest: "Je regarde ça" });
    assert.deepEqual(splitSentences("Voir M. Dupont demain. "), { sentences: ["Voir M. Dupont demain."], rest: "" });
    assert.equal(speakable("**Oui** — voir https://x.io/a et `code`"), "Oui , voir le lien dans le chat et code");
  });
});

describe("la politique de parole", () => {
  const make = (mode: "observer" | "on_demand" | "participant", muted = false, per10 = 2) => {
    let now = 1_000_000;
    const floor = new Floor({ mode: () => mode, muted: () => muted, proactivePer10Min: per10, now: () => now });
    return { floor, tick: (ms: number) => { now += ms; } };
  };
  const plain = { kind: "speech" as const, addressed: false, question: false, roundTable: false };

  it("à la demande : il répond quand on l'interpelle, à voix haute, sinon se tait", () => {
    const { floor } = make("on_demand");
    assert.deepEqual(floor.decide({ ...plain, addressed: true }), { consult: true, reason: "interpellé", proactive: false, reply: "voice" });
    assert.equal(floor.decide({ ...plain, question: true }).consult, false);
    assert.equal(floor.decide({ ...plain, roundTable: true }).consult, false);
  });

  it("interpellé dans le chat, en observateur ou micro coupé : réponse écrite", () => {
    assert.equal(make("on_demand").floor.decide({ ...plain, kind: "chat", addressed: true }).reply, "chat");
    assert.equal(make("observer").floor.decide({ ...plain, addressed: true }).reply, "chat");
    assert.equal(make("on_demand", true).floor.decide({ ...plain, addressed: true }).reply, "chat");
    assert.equal(make("observer").floor.decide({ ...plain, question: true }).consult, false);
  });

  it("participant : spontané au bon moment, avec pause et budget", () => {
    const { floor, tick } = make("participant", false, 2);
    const round = floor.decide({ ...plain, roundTable: true });
    assert.equal(round.consult, true);
    assert.equal(round.proactive, true);
    assert.equal(round.reply, "voice");
    // Pause entre deux consultations spontanées.
    assert.equal(floor.decide({ ...plain, question: true }).consult, false);
    tick(PROACTIVE_COOLDOWN_MS + 1);
    const q = floor.decide({ ...plain, question: true });
    assert.equal(q.consult, true);
    assert.equal(q.reply, "chat");
    // Le budget ne compte que ce qu'il a vraiment dit.
    floor.noteProactive();
    floor.noteProactive();
    tick(PROACTIVE_COOLDOWN_MS + 1);
    assert.equal(floor.budgetLeft(), 0);
    assert.match(floor.decide({ ...plain, question: true }).reason, /budget/);
    tick(10 * 60_000);
    assert.equal(floor.budgetLeft(), 2);
    // Interpellé, il répond même sans budget.
    assert.equal(floor.decide({ ...plain, addressed: true }).consult, true);
  });

  it("participant : un long échange sans lui ouvre une consultation", () => {
    const { floor } = make("participant");
    for (let i = 0; i < 5; i++) assert.equal(floor.decide(plain).consult, false);
    assert.equal(floor.decide(plain).consult, true);
  });
});

describe("l'audio", () => {
  it("PCM16LE aller-retour, accumulation d'octets coupés au milieu d'un échantillon", () => {
    const a = new Int16Array([0, 1, -1, 32767, -32768, 1234]);
    assert.deepEqual([...bufferToInt16(int16ToBuffer(a))], [...a]);
    const bytes = int16ToBuffer(a);
    const acc = new PcmAccumulator();
    const got = concat([acc.push(bytes.subarray(0, 3)), acc.push(bytes.subarray(3, 8)), acc.push(bytes.subarray(8))]);
    assert.deepEqual([...got], [...a]);
  });

  it("ré-échantillonnage, niveau, trames, WAV", () => {
    const tone = new Int16Array(48_000).map((_, i) => Math.round(Math.sin(i / 10) * 10_000));
    const down = resample(tone, 48_000, 16_000);
    assert.equal(down.length, 16_000);
    assert.ok(rms(down) > 0.15 && rms(down) < 0.3);
    assert.equal(rms(new Int16Array(100)), 0);
    assert.deepEqual(frames(new Int16Array(700)).map((f) => f.length), [320, 320, 60]);
    const w = wav(new Int16Array(16_000));
    assert.equal(w.subarray(0, 4).toString(), "RIFF");
    assert.equal(w.readUInt32LE(24), 16_000);
    assert.equal(w.length, 44 + 32_000);
  });
});

describe("les réglages et les liens de réunion", () => {
  it("valeurs par défaut, bornes, valeurs absurdes", () => {
    const s = meetingSettingsOf({ speaking_mode: "bavard", max_turn_seconds: 999, proactive_per_10min: -3, aliases: ["Léa", "Léa", " ", "Lea"], auto_join: "mentioned" });
    assert.equal(s.speakingMode, "on_demand");
    assert.equal(s.maxTurnSeconds, 60);
    assert.equal(s.proactivePer10Min, 0);
    assert.deepEqual(s.aliases, ["Léa", "Lea"]);
    assert.equal(s.autoJoin, "mentioned");
    assert.equal(s.language, "fr");
    assert.equal(s.prepare, true);
    assert.equal(meetingSettingsOf(null).maxMinutes, 120);
  });

  it("reconnaître Teams, Meet, Zoom, Webex", () => {
    assert.equal(platformOf("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x"), "teams");
    assert.equal(platformOf("https://teams.live.com/meet/9876"), "teams");
    assert.equal(platformOf("https://meet.google.com/abc-defg-hij"), "meet");
    assert.equal(platformOf("https://us02web.zoom.us/j/123456?pwd=abc"), "zoom");
    assert.equal(platformOf("https://acme.webex.com/meet/jdoe"), "webex");
    assert.equal(platformOf("https://example.com/x"), "other");
    assert.equal(normalizeMeetingUrl("http://meet.google.com/abc"), null);
    assert.equal(normalizeMeetingUrl("https://meet.google.com/abc-defg-hij)."), "https://meet.google.com/abc-defg-hij");
    assert.deepEqual(meetingLinkIn("<@U1> rejoins <https://meet.google.com/abc-defg-hij|la réunion>"),
      { url: "https://meet.google.com/abc-defg-hij", platform: "meet" });
    assert.equal(meetingLinkIn("voir https://example.com"), null);
  });
});

describe("lire la réponse du réflexe", () => {
  const types = (evts: ReflexEvent[]) => evts.map((e) => e.type === "say" ? `say:${e.sentence}` : e.type === "silent" ? "silent" : `${e.type}:${e.text}`);

  it("les gestes étiquetés", () => {
    assert.deepEqual(types(parseReflex("SAY: Oui, je regarde. Une minute.\nTASK: Chercher le CA du T3\nCHAT: Je reviens avec le détail.", "say")), [
      "say:Oui, je regarde.", "say:Une minute.", "task:Chercher le CA du T3", "chat:Je reviens avec le détail.",
    ]);
    assert.deepEqual(types(parseReflex("SILENT", "say")), ["silent"]);
    assert.deepEqual(types(parseReflex("  silent\n", "say")), ["silent"]);
  });

  it("un texte sans étiquette part dans le canal attendu", () => {
    assert.deepEqual(types(parseReflex("Oui bien sûr. C'est prêt", "say")), ["say:Oui bien sûr.", "say:C'est prêt"]);
    assert.deepEqual(types(parseReflex("Voici le lien : https://x.io", "chat")), ["chat:Voici le lien : https://x.io"]);
  });

  it("au fil de l'eau : une phrase dite dès qu'elle est finie, même coupée au milieu d'un mot", () => {
    const p = new ReflexParser("say");
    const seen: string[] = [];
    for (const chunk of ["SA", "Y: Bonj", "our à tous. Je reg", "arde ", "ça.\nCH", "AT: lien", "\nTASK: vérifier"]) {
      seen.push(...types(p.push(chunk)));
      if (chunk === "our à tous. Je reg") assert.deepEqual(seen, ["say:Bonjour à tous."]);
    }
    seen.push(...types(p.end()));
    assert.deepEqual(seen, ["say:Bonjour à tous.", "say:Je regarde ça.", "chat:lien", "task:vérifier"]);
  });

  it("une réponse SAY sur plusieurs lignes", () => {
    assert.deepEqual(types(parseReflex("SAY: D'accord.\nOn fait comme ça\nCHAT: ok", "say")), ["say:D'accord.", "say:On fait comme ça", "chat:ok"]);
  });
});

describe("Deepgram", () => {
  it("les paramètres de l'écoute", () => {
    const p = deepgramParams({ diarize: true, keyterms: ["Léa", "Lea"] });
    assert.equal(p.get("encoding"), "linear16");
    assert.equal(p.get("sample_rate"), "16000");
    assert.equal(p.get("diarize"), "true");
    assert.deepEqual(p.getAll("keyterm"), ["Léa", "Lea"]);
    assert.equal(deepgramParams({ diarize: false }).get("diarize"), null);
    // La langue de l'agent, « multi » pour une réunion bilingue ou faute de langue.
    const saved = process.env.DEEPGRAM_STT_LANGUAGE;
    delete process.env.DEEPGRAM_STT_LANGUAGE;
    try {
      assert.equal(deepgramParams({ diarize: false, language: "fr" }).get("language"), "fr");
      assert.equal(deepgramParams({ diarize: false, language: "multi" }).get("language"), "multi");
      assert.equal(deepgramParams({ diarize: false }).get("language"), "multi");
    } finally {
      if (saved !== undefined) process.env.DEEPGRAM_STT_LANGUAGE = saved;
    }
  });

  it("les messages → partiel, final, fin d'énoncé, locuteur majoritaire", () => {
    const seen: string[] = [];
    const ev: SttEvents = {
      onPartial: (t, s) => seen.push(`partial:${t}:${s}`),
      onFinal: (t, s, e) => seen.push(`final:${t}:${s}:${e}`),
      onUtteranceEnd: () => seen.push("end"),
      onSpeechStarted: () => seen.push("start"),
      onError: (m) => seen.push(`error:${m}`),
    };
    const res = (transcript: string, is_final: boolean, speech_final: boolean, speakers: number[] = []) => JSON.stringify({
      type: "Results", is_final, speech_final, channel: { alternatives: [{ transcript, words: speakers.map((speaker) => ({ speaker })) }] },
    });
    dispatchDeepgram(JSON.stringify({ type: "SpeechStarted" }), ev);
    dispatchDeepgram(res("Léa tu", false, false, [1, 1]), ev);
    dispatchDeepgram(res("Léa tu as vu", true, true, [1, 0, 1, 1]), ev);
    dispatchDeepgram(res("", true, true), ev);
    dispatchDeepgram(JSON.stringify({ type: "UtteranceEnd" }), ev);
    dispatchDeepgram("pas du json", ev);
    assert.deepEqual(seen, ["start", "partial:Léa tu:1", "final:Léa tu as vu:1:true", "end", "end"]);
    assert.equal(majoritySpeaker([]), null);
  });
});

describe("la voix", () => {
  it("le fournisseur configuré, la voix par fournisseur", () => {
    const saved = { el: process.env.ELEVENLABS_API_KEY, dg: process.env.DEEPGRAM_API_KEY };
    try {
      process.env.ELEVENLABS_API_KEY = "";
      process.env.DEEPGRAM_API_KEY = "k";
      assert.equal(usableProvider("elevenlabs"), "deepgram");
      process.env.DEEPGRAM_API_KEY = "";
      assert.equal(usableProvider("elevenlabs"), null);
      process.env.ELEVENLABS_API_KEY = "k";
      assert.equal(usableProvider("deepgram"), "elevenlabs");
    } finally {
      process.env.ELEVENLABS_API_KEY = saved.el ?? "";
      process.env.DEEPGRAM_API_KEY = saved.dg ?? "";
    }
    assert.equal(voiceFor("deepgram", "aura-2-agathe-fr"), "aura-2-agathe-fr");
    // Sans voix choisie, celle de la langue de l'agent.
    const savedModel = process.env.DEEPGRAM_TTS_MODEL;
    delete process.env.DEEPGRAM_TTS_MODEL;
    try {
      assert.equal(voiceFor("deepgram", "", "fr"), "aura-2-agathe-fr");
      assert.equal(voiceFor("deepgram", "", "en"), "aura-2-thalia-en");
      assert.equal(voiceFor("deepgram", "", "xx"), "aura-2-thalia-en");
    } finally {
      if (savedModel !== undefined) process.env.DEEPGRAM_TTS_MODEL = savedModel;
    }
    assert.match(voiceFor("deepgram", "EXAVITQu4vr4xnSDxMaL"), /^aura/);
    assert.equal(voiceFor("elevenlabs", "abc123"), "abc123");
    assert.doesNotMatch(voiceFor("elevenlabs", "aura-2-thalia-en"), /^aura/);
  });
});

describe("les consignes du modèle", () => {
  it("le mode, la confidentialité, le principal, le format", () => {
    const s = reflexSystem({ name: "Léa", persona: "analyste", soul: "Directe.", preferences: "- [ton] tutoie\n- ![sécurité] jamais de chiffres client\nbruit", language: "fr" },
      { platform: "teams", mode: "observer", principal: "Camille", external: true });
    assert.match(s, /Microsoft Teams/);
    assert.match(s, /observateur/);
    assert.match(s, /extérieures/);
    assert.match(s, /validée par Camille/);
    assert.match(s, /^SILENT$/m);
    assert.doesNotMatch(s, /—/);
    assert.equal(preferencesDigest("- [a] x\n- ![b] y\nautre"), "- ![b] y\n- [a] x");
  });

  it("la transcription garde la fin", () => {
    const t = transcriptLines([
      { at: 0, speaker: "Marc", ref: null, text: "a".repeat(50), byAgent: false, kind: "speech" },
      { at: 1, speaker: "Léa", ref: null, text: "fin", byAgent: true, kind: "chat", interrupted: true },
    ], "Léa", 40);
    assert.match(t, /^…/);
    assert.match(t, /Léa \(toi\) \[chat\] : fin \(coupé\)$/);
  });
});

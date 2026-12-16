// La plomberie audio du bot, dans un vrai Chrome, sans réunion externe : une
// page locale ouvre deux RTCPeerConnection en boucle (un « participant » qui
// parle : un son de 440 Hz) ; le script injecté doit l'entendre (remontée
// PCM 16 kHz non silencieuse), et la voix jouée par l'agent doit sortir par le
// micro que la page a reçu de getUserMedia.
//
// Lance un navigateur : MEETING_BROWSER_E2E=1 pour l'exécuter.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bufferToInt16, int16ToBuffer, rms } from "../../audio.ts";
import { pageScript } from "./bot.ts";
import { installMeetingAudio, observeChat } from "./inject.ts";

const run = process.env.MEETING_BROWSER_E2E === "1";

describe("le script injecté du bot (Chrome)", { skip: !run, timeout: 60_000 }, () => {
  it("entend un participant WebRTC, parle par le faux micro, lit le chat", async () => {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      channel: process.env.MEETING_BROWSER_CHANNEL || "chrome",
      headless: true,
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const context = await browser.newContext();
      const heard: Int16Array[] = [];
      const chats: string[] = [];
      await context.exposeBinding("__fosAudio", (_s, b64: string) => { heard.push(bufferToInt16(Buffer.from(b64, "base64"))); });
      await context.exposeBinding("__fosChat", (_s, raw: string) => { chats.push(raw); });
      await context.addInitScript({ content: pageScript(installMeetingAudio) });
      const page = await context.newPage();
      // localhost est un contexte sécurisé (getUserMedia), servi sans serveur.
      await page.route("http://localhost/reunion", (r) => r.fulfill({ contentType: "text/html", body: "<html><body><div id='chat'></div></body></html>" }));
      await page.goto("http://localhost/reunion");

      // Un participant distant : un oscillateur envoyé d'un RTCPeerConnection à l'autre.
      await page.evaluate(async () => {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        osc.frequency.value = 440;
        const dst = ctx.createMediaStreamDestination();
        osc.connect(dst);
        osc.start();
        const a = new RTCPeerConnection();
        const b = new RTCPeerConnection();
        a.onicecandidate = (e) => { if (e.candidate) b.addIceCandidate(e.candidate); };
        b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate); };
        a.addTrack(dst.stream.getAudioTracks()[0], dst.stream);
        const offer = await a.createOffer();
        await a.setLocalDescription(offer);
        await b.setRemoteDescription(offer);
        const answer = await b.createAnswer();
        await b.setLocalDescription(answer);
        await a.setRemoteDescription(answer);
        (window as unknown as { __keep: unknown[] }).__keep = [ctx, a, b];
      });
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && !heard.some((p) => rms(p) > 0.01)) await page.waitForTimeout(200);
      assert.ok(heard.length > 0, "le bot remonte l'audio de la réunion");
      assert.ok(heard.some((p) => rms(p) > 0.01), "et ce n'est pas du silence");

      // L'agent parle : la page lit son micro (getUserMedia) et doit y entendre la voix.
      await page.evaluate(async () => {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        ctx.createMediaStreamSource(mic).connect(an);
        (window as unknown as { __an: AnalyserNode }).__an = an;
      });
      const tone = new Int16Array(16_000).map((_, i) => Math.round(Math.sin((2 * Math.PI * 300 * i) / 16_000) * 12_000));
      await page.evaluate((b64) => (window as unknown as { __fos: { play(d: string): void } }).__fos.play(b64), int16ToBuffer(tone).toString("base64"));
      await page.waitForTimeout(400);
      const level = await page.evaluate(() => {
        const an = (window as unknown as { __an: AnalyserNode }).__an;
        const buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(buf);
        return Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
      });
      assert.ok(level > 0.05, `la voix de l'agent sort par le micro (niveau ${level.toFixed(3)})`);
      // Couper : plus rien ne sort.
      await page.evaluate(() => (window as unknown as { __fos: { stop(): void } }).__fos.stop());
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => {
        const an = (window as unknown as { __an: AnalyserNode }).__an;
        const buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(buf);
        return Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
      });
      assert.ok(after < 0.01, `coupée, la voix s'arrête (niveau ${after.toFixed(3)})`);

      // Le chat : un message ajouté après l'installation remonte, pas ceux d'avant.
      await page.evaluate(() => {
        document.getElementById("chat")!.innerHTML = "<div class='msg'><span class='who'>Marc</span><span class='txt'>déjà là</span></div>";
      });
      await page.evaluate(pageScript(observeChat, { item: [".msg"], author: [".who"], text: [".txt"] }));
      await page.evaluate(() => {
        document.getElementById("chat")!.insertAdjacentHTML("beforeend", "<div class='msg'><span class='who'>Inès</span><span class='txt'>Léa, tu as le lien ?</span></div>");
      });
      await page.waitForTimeout(300);
      assert.deepEqual(chats.map((c) => JSON.parse(c)), [{ author: "Inès", text: "Léa, tu as le lien ?" }]);
    } finally {
      await browser.close();
    }
  });
});

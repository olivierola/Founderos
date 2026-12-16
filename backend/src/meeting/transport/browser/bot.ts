// Notre bot de réunion : un Chromium piloté par Playwright, qui rejoint Teams,
// Meet ou Zoom comme un invité. Gratuit, sans service tiers, sans compte.
//
//   MEETING_BROWSER_PATH      un exécutable Chrome/Chromium précis
//   MEETING_BROWSER_CHANNEL   « chrome » (défaut), « msedge », ou « chromium »
//                             (le Chromium de Playwright : npx playwright install chromium)
//   MEETING_BROWSER_HEADLESS  0 pour voir le bot travailler (réglage des sélecteurs)
//   MEETING_BOT_DEBUG_DIR     où ranger les captures d'écran des échecs
//
// Le son passe par le script injecté (inject.ts) ; les parcours d'entrée et
// le chat par les pilotes de plateforme (platforms.ts).

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { bufferToInt16, int16ToBuffer } from "../../audio.ts";
import type { Platform } from "../../types.ts";
import type { MeetingTransport, TransportHandlers } from "../types.ts";
import { installMeetingAudio, observeChat } from "./inject.ts";
import { driverFor, type PlatformDriver } from "./platforms.ts";

/** Plus longtemps que ça en salle d'attente : personne ne l'a fait entrer. */
const WAITING_ROOM_MS = 15 * 60_000;
/** Sans signe de la réunion après le clic sur « Rejoindre » : échec. */
const JOIN_MS = 90_000;
/** Seul dans la réunion pendant ce temps : il part. */
const ALONE_MS = 3 * 60_000;

/**
 * Une fonction du backend, en texte exécutable dans la page. Sous tsx
 * (esbuild, keepNames), le corps d'une fonction appelle un assistant
 * `__name` qui n'existe que dans le module Node : on le définit, neutre,
 * avant l'appel. Le build tsc n'en produit pas ; la définition est alors inutile et sans effet.
 */
export function pageScript(fn: (...args: never[]) => unknown, arg?: unknown): string {
  const call = arg === undefined ? "()" : `(${JSON.stringify(arg)})`;
  return `(() => { var __name = (t) => t; (${fn.toString()})${call}; })();`;
}

export function browserBotSupports(platform: Platform): boolean {
  return !!driverFor(platform);
}

async function launch(): Promise<Browser> {
  let pw: typeof import("playwright-core");
  try {
    pw = await import("playwright-core");
  } catch {
    throw new Error("playwright-core n'est pas installé dans le backend (npm install)");
  }
  const headless = process.env.MEETING_BROWSER_HEADLESS !== "0";
  const base = {
    headless,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-blink-features=AutomationControlled",
      "--lang=en-US",
      "--no-default-browser-check",
      "--no-first-run",
    ],
    ignoreDefaultArgs: ["--enable-automation"],
  };
  const attempts: Array<Record<string, unknown>> = [];
  if (process.env.MEETING_BROWSER_PATH) attempts.push({ executablePath: process.env.MEETING_BROWSER_PATH });
  const channel = process.env.MEETING_BROWSER_CHANNEL || "chrome";
  if (channel !== "chromium") attempts.push({ channel });
  attempts.push({});
  let last: unknown = null;
  for (const extra of attempts) {
    try { return await pw.chromium.launch({ ...base, ...extra }); } catch (e) { last = e; }
  }
  throw new Error(`aucun navigateur pour le bot (Chrome installé, ou npx playwright install chromium) : ${last instanceof Error ? last.message.split("\n")[0] : String(last)}`);
}

export class BrowserBotTransport implements MeetingTransport {
  readonly kind = "browser" as const;
  readonly separateStreams = false;
  readonly ref = null;
  private h: TransportHandlers | null = null;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private driver: PlatformDriver;
  /** Les gestes dans la page, un par un, dans l'ordre (son, chat). */
  private chain: Promise<unknown> = Promise.resolve();
  private sent: string[] = [];
  private closed = false;
  private monitor: NodeJS.Timeout | null = null;

  constructor(private o: { meetingId: string; url: string; platform: Platform; botName: string }) {
    const d = driverFor(o.platform);
    if (!d) throw new Error(`le bot navigateur ne sait pas rejoindre ${o.platform}`);
    this.driver = d;
  }

  private log(m: string) { console.warn(`[meeting-bot ${this.o.meetingId.slice(0, 8)}] ${m}`); }

  private async snapshot(why: string) {
    const dir = process.env.MEETING_BOT_DEBUG_DIR;
    if (!dir || !this.page) return;
    try {
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${this.o.meetingId.slice(0, 8)}-${Date.now()}-${why.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.png`);
      await this.page.screenshot({ path: file, fullPage: true });
      this.log(`capture : ${file}`);
    } catch { /* page fermée */ }
  }

  async join(h: TransportHandlers): Promise<void> {
    this.h = h;
    h.onState("joining", "lancement du navigateur");
    this.browser = await launch();
    const version = this.browser.version().split(".")[0];
    this.context = await this.browser.newContext({
      locale: "en-US",
      permissions: ["microphone", "camera"],
      viewport: { width: 1280, height: 800 },
      // Un navigateur ordinaire : les plateformes refusent souvent « HeadlessChrome ».
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`,
      extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    });
    await this.context.exposeBinding("__fosAudio", (_src, b64: string) => {
      if (this.closed || typeof b64 !== "string") return;
      this.h?.onAudio(bufferToInt16(Buffer.from(b64, "base64")));
    });
    await this.context.exposeBinding("__fosChat", (_src, raw: string) => this.onChatRaw(raw));
    await this.context.addInitScript({ content: pageScript(installMeetingAudio) });
    this.page = await this.context.newPage();
    // La suite (entrée, salle d'attente) se déroule sans bloquer la session.
    void this.enter().catch(async (err) => {
      const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
      await this.snapshot("echec-entree");
      await this.close();
      this.h?.onState("failed", msg);
    });
  }

  private async enter() {
    const page = this.page!;
    await page.goto(this.driver.url(this.o.url), { waitUntil: "domcontentloaded", timeout: 60_000 });
    await this.driver.join(page, this.o.botName);
    this.h?.onState("joining", "demande d'entrée envoyée");
    const start = Date.now();
    let waiting = false;
    for (;;) {
      if (this.closed) return;
      const s = await this.driver.state(page);
      if (s === "in_call") break;
      if (s === "denied") { await this.snapshot("refuse"); throw new Error("entrée refusée par la réunion"); }
      if (s === "ended") throw new Error("la réunion est terminée");
      if (s === "waiting_room" && !waiting) { waiting = true; this.h?.onState("waiting_room", "en salle d'attente : quelqu'un doit le faire entrer"); }
      if (waiting && Date.now() - start > WAITING_ROOM_MS) throw new Error("personne ne l'a fait entrer (salle d'attente)");
      if (!waiting && Date.now() - start > JOIN_MS) { await this.snapshot("entree-inconnue"); throw new Error("la page de réunion ne répond pas comme prévu"); }
      await page.waitForTimeout(1500);
    }
    // Entré.
    await this.driver.frame(page).evaluate((label) => { (window as unknown as { __fos?: { label: string } }).__fos!.label = label; }, this.o.botName).catch(() => {});
    await this.driver.afterJoin(page).catch(() => {});
    await this.driver.frame(page).evaluate(pageScript(observeChat, this.driver.chat)).catch((e) => this.log(`chat non observé : ${e instanceof Error ? e.message : e}`));
    this.h?.onState("in_call");
    this.watch();
  }

  /** Toutes les 3 s : la réunion est-elle finie, l'agent est-il seul ? */
  private watch() {
    let aloneSince: number | null = null;
    this.monitor = setInterval(() => {
      const page = this.page;
      if (!page || this.closed) return;
      void (async () => {
        const s = await this.driver.state(page);
        if (s === "ended" || s === "denied") {
          await this.close();
          this.h?.onState("ended", s === "denied" ? "retiré de la réunion" : "réunion terminée");
          return;
        }
        const n = await this.driver.participantCount(page);
        if (n === 1) {
          aloneSince ??= Date.now();
          if (Date.now() - aloneSince > ALONE_MS) {
            await this.leave();
            this.h?.onState("ended", "plus personne dans la réunion");
          }
        } else aloneSince = null;
      })().catch(() => {});
    }, 3000);
    this.monitor.unref?.();
  }

  private onChatRaw(raw: string) {
    if (this.closed) return;
    let m: { author?: string; text?: string };
    try { m = JSON.parse(raw); } catch { return; }
    const text = String(m.text ?? "").trim();
    if (!text) return;
    // Ses propres messages reviennent par la page : on les reconnaît (le texte
    // lu peut porter un préfixe, jamais être plus court que ce qu'il a écrit).
    const i = this.sent.findIndex((s) => s === text || text.endsWith(s));
    if (i >= 0) { this.sent.splice(i, 1); return; }
    const author = String(m.author ?? "").trim();
    if (/^(you|vous)$/i.test(author) || author === this.o.botName) return;
    this.h?.onChat({ author: author || "Participant", authorRef: author || null, text, toAgent: false });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  play(pcm: Int16Array): void {
    const page = this.page;
    if (!page || this.closed) return;
    const b64 = int16ToBuffer(pcm).toString("base64");
    void this.enqueue(() => this.driver.frame(page).evaluate((data) => {
      (window as unknown as { __fos?: { play(d: string): void } }).__fos?.play(data);
    }, b64)).catch(() => {});
  }

  flush(): void {
    const page = this.page;
    if (!page || this.closed) return;
    // Hors file : la coupure doit passer devant le son en attente.
    void this.driver.frame(page).evaluate(() => { (window as unknown as { __fos?: { stop(): void } }).__fos?.stop(); }).catch(() => {});
  }

  async sendChat(text: string): Promise<void> {
    const page = this.page;
    if (!page || this.closed) return;
    const limit = this.driver.chatLimit;
    const parts = text.length <= limit ? [text] : text.match(new RegExp(`[\\s\\S]{1,${limit}}(\\s|$)`, "g")) ?? [text.slice(0, limit)];
    for (const part of parts) {
      const p = part.trim();
      if (!p) continue;
      this.sent.push(p);
      if (this.sent.length > 30) this.sent.shift();
      await this.enqueue(() => this.driver.sendChat(page, p.replace(/\n+/g, " ")));
    }
  }

  async leave(): Promise<void> {
    if (this.page && !this.closed) await this.driver.leave(this.page).catch(() => {});
    await this.close();
  }

  private async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.monitor) clearInterval(this.monitor);
    await this.context?.close().catch(() => {});
    await this.browser?.close().catch(() => {});
    this.page = null;
  }
}

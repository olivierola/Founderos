// Les parcours d'entrée de notre bot, plateforme par plateforme, en invité :
// le nom, la caméra coupée, « Rejoindre », la salle d'attente, le chat, la
// sortie. Les sélecteurs suivent les interfaces web de novembre 2026 ; ils
// changent quand Google, Microsoft ou Zoom refont leur page. Ils sont donc
// rassemblés ici, en listes de repli (le premier visible gagne), et le bot
// fait une capture d'écran à chaque échec (MEETING_BOT_DEBUG_DIR) pour les
// corriger vite. L'interface est forcée en anglais (lang, hl) pour que les
// libellés ne dépendent pas de la langue de la machine.

import type { Frame, Page } from "playwright-core";
import type { Platform } from "../../types.ts";

export type BotState = "in_call" | "waiting_room" | "denied" | "ended" | "unknown";

export interface ChatSelectors { item: string[]; author: string[]; text: string[] }

export interface PlatformDriver {
  platform: Platform;
  /** L'adresse à ouvrir (client web, interface en anglais). */
  url(raw: string): string;
  /** Le cadre où vit la réunion (Zoom : l'iframe du client web). */
  frame(page: Page): Frame;
  /** Remplir le nom, couper la caméra, demander à entrer. */
  join(page: Page, botName: string): Promise<void>;
  state(page: Page): Promise<BotState>;
  /** Une fois entré : brancher le son (Zoom), ouvrir le chat. */
  afterJoin(page: Page): Promise<void>;
  sendChat(page: Page, text: string): Promise<void>;
  /** Le nombre de participants affiché, bot compris ; null si illisible. */
  participantCount(page: Page): Promise<number | null>;
  leave(page: Page): Promise<void>;
  chat: ChatSelectors;
  /** Limite de longueur d'un message de chat. */
  chatLimit: number;
}

type Target = Page | Frame;

/** Clique le premier candidat visible. */
export async function clickAny(t: Target, candidates: string[], timeout = 2500): Promise<boolean> {
  for (const sel of candidates) {
    const loc = t.locator(sel).first();
    try {
      if (await loc.isVisible()) { await loc.click({ timeout }); return true; }
    } catch { /* candidat suivant */ }
  }
  return false;
}

export async function visibleAny(t: Target, candidates: string[]): Promise<boolean> {
  for (const sel of candidates) {
    try { if (await t.locator(sel).first().isVisible()) return true; } catch { /* candidat suivant */ }
  }
  return false;
}

async function fillAny(t: Target, candidates: string[], value: string): Promise<boolean> {
  for (const sel of candidates) {
    const loc = t.locator(sel).first();
    try {
      if (await loc.isVisible()) { await loc.fill(value, { timeout: 2500 }); return true; }
    } catch { /* candidat suivant */ }
  }
  return false;
}

async function bodyText(t: Target): Promise<string> {
  try { return await t.locator("body").innerText({ timeout: 2000 }); } catch { return ""; }
}

/** Attend qu'un des candidats soit visible (sans erreur : false au bout du délai). */
async function waitAny(t: Target, candidates: string[], ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await visibleAny(t, candidates)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Écrire dans une zone de saisie (textarea ou contenteditable) puis Entrée. */
async function typeAndSend(t: Target, inputs: string[], text: string): Promise<void> {
  for (const sel of inputs) {
    const loc = t.locator(sel).first();
    try {
      if (!(await loc.isVisible())) continue;
      await loc.click({ timeout: 2000 });
      const editable = await loc.evaluate((el) => (el as HTMLElement).isContentEditable);
      if (editable) await loc.pressSequentially(text, { delay: 2 });
      else await loc.fill(text);
      await loc.press("Enter");
      return;
    } catch { /* candidat suivant */ }
  }
  throw new Error("zone de saisie du chat introuvable");
}

function digits(s: string | null | undefined): number | null {
  const m = String(s ?? "").match(/\d+/);
  return m ? Number(m[0]) : null;
}

// ── Google Meet ─────────────────────────────────────────────────────────────

const MEET_LEAVE = ["[aria-label*='Leave call' i]", "role=button[name=/leave call/i]"];
const MEET_CHAT_BUTTON = ["[aria-label*='Chat with everyone' i]", "role=button[name=/chat with everyone/i]"];

const meet: PlatformDriver = {
  platform: "meet",
  url(raw) {
    const u = new URL(raw);
    u.searchParams.set("hl", "en");
    return u.toString();
  },
  frame: (page) => page.mainFrame(),
  async join(page, botName) {
    await waitAny(page, ["input[aria-label='Your name']", "input[placeholder='Your name']", "role=button[name=/ask to join|join now/i]"], 30_000);
    await clickAny(page, ["role=button[name=/^got it$/i]", "role=button[name=/^dismiss$/i]"], 1500);
    await fillAny(page, ["input[aria-label='Your name']", "input[placeholder='Your name']", "input[type='text']"], botName);
    await clickAny(page, ["[aria-label*='Turn off camera' i]", "role=button[name=/turn off camera/i]"], 1500);
    if (!await clickAny(page, ["role=button[name=/^ask to join$/i]", "role=button[name=/^join now$/i]", "role=button[name=/^join$/i]"], 5000)) {
      throw new Error("bouton « Ask to join » introuvable");
    }
  },
  async state(page) {
    if (await visibleAny(page, MEET_LEAVE)) return "in_call";
    const text = await bodyText(page);
    if (/you can't join this call|denied your request|no one responded to your request|you've been removed/i.test(text)) return "denied";
    if (/you left the meeting|the call has ended|return to home screen|you've left the call/i.test(text)) return "ended";
    if (/asking to be let in|please wait until a meeting host|someone will let you in soon/i.test(text)) return "waiting_room";
    return "unknown";
  },
  async afterJoin(page) {
    await clickAny(page, ["role=button[name=/^got it$/i]", "role=button[name=/^dismiss$/i]", "role=button[name=/^close$/i]"], 1500);
    await clickAny(page, MEET_CHAT_BUTTON, 2500);
  },
  async sendChat(page, text) {
    const inputs = ["textarea[aria-label*='Send a message' i]", "textarea[placeholder*='Send a message' i]", "[aria-label*='Send a message' i][contenteditable='true']"];
    if (!await visibleAny(page, inputs)) await clickAny(page, MEET_CHAT_BUTTON, 2500);
    await typeAndSend(page, inputs, text);
  },
  async participantCount(page) {
    for (const sel of ["[aria-label*='Show everyone' i]", "[aria-label^='People' i]", "role=button[name=/people|show everyone/i]"]) {
      try {
        const loc = page.locator(sel).first();
        if (!(await loc.isVisible())) continue;
        const n = digits(await loc.innerText()) ?? digits(await loc.getAttribute("aria-label"));
        if (n) return n;
      } catch { /* candidat suivant */ }
    }
    return null;
  },
  async leave(page) {
    await clickAny(page, MEET_LEAVE, 3000);
  },
  chat: {
    item: ["[data-message-id]"],
    author: ["[data-sender-name]", ".poVWob", ".ZNiiKc"],
    text: ["[jsname='dTKtvb']", "[data-message-text]"],
  },
  chatLimit: 480,
};

// ── Microsoft Teams (client web, invité anonyme) ────────────────────────────

const TEAMS_LEAVE = ["#hangup-button", "[data-tid='hangup-main-btn']", "[data-tid='call-hangup']", "role=button[name=/^leave$/i]"];
const TEAMS_CHAT_BUTTON = ["#chat-button", "[data-tid='chat-button']", "role=button[name=/^chat$/i]"];

const teams: PlatformDriver = {
  platform: "teams",
  url(raw) {
    const u = new URL(raw);
    // Rester dans le navigateur, sans proposer l'application de bureau.
    u.searchParams.set("msLaunch", "false");
    u.searchParams.set("suppressPrompt", "true");
    u.searchParams.set("directDl", "true");
    u.searchParams.set("enableMobilePage", "true");
    return u.toString();
  },
  frame: (page) => page.mainFrame(),
  async join(page, botName) {
    await clickAny(page, ["[data-tid='joinOnWeb']", "role=button[name=/continue on this browser|join on the web instead/i]"], 4000);
    await waitAny(page, ["[data-tid='prejoin-display-name-input']", "input[placeholder*='name' i]", "[data-tid='prejoin-join-button']"], 45_000);
    await fillAny(page, ["[data-tid='prejoin-display-name-input']", "input[placeholder*='name' i]"], botName);
    await clickAny(page, ["[data-tid='toggle-video'][aria-checked='true']", "[title*='Turn camera off' i]", "role=switch[name=/camera/i][checked]"], 1500);
    if (!await clickAny(page, ["[data-tid='prejoin-join-button']", "role=button[name=/^join now$/i]"], 5000)) {
      throw new Error("bouton « Join now » introuvable");
    }
  },
  async state(page) {
    if (await visibleAny(page, TEAMS_LEAVE)) return "in_call";
    const text = await bodyText(page);
    if (/you've been removed|denied entry|you were denied|your request to join was declined|no one responded/i.test(text)) return "denied";
    if (/you left the meeting|the meeting has ended|meeting ended|thanks for joining/i.test(text)) return "ended";
    if (/someone in the meeting should let you in soon|waiting for someone to let you in|we've let people in the meeting know you're waiting|lobby/i.test(text)) return "waiting_room";
    return "unknown";
  },
  async afterJoin(page) {
    await clickAny(page, ["role=button[name=/^dismiss$/i]", "role=button[name=/^got it$/i]"], 1500);
    await clickAny(page, TEAMS_CHAT_BUTTON, 2500);
  },
  async sendChat(page, text) {
    const inputs = ["[data-tid='ckeditor']", "[role='textbox'][contenteditable='true']", "div[contenteditable='true'][aria-label*='message' i]"];
    if (!await visibleAny(page, inputs)) await clickAny(page, TEAMS_CHAT_BUTTON, 2500);
    await typeAndSend(page, inputs, text);
  },
  async participantCount(page) {
    for (const sel of ["[data-tid='roster-button']", "#roster-button", "role=button[name=/people|participants/i]"]) {
      try {
        const loc = page.locator(sel).first();
        if (!(await loc.isVisible())) continue;
        const n = digits(await loc.innerText()) ?? digits(await loc.getAttribute("aria-label"));
        if (n) return n;
      } catch { /* candidat suivant */ }
    }
    return null;
  },
  async leave(page) {
    await clickAny(page, TEAMS_LEAVE, 3000);
  },
  chat: {
    item: ["[data-tid='chat-pane-message']", "[data-tid='chat-pane-item']"],
    author: ["[data-tid='message-author-name']"],
    text: ["[id^='content-']", "[data-tid='chat-pane-message'] div[dir='auto']"],
  },
  chatLimit: 3500,
};

// ── Zoom (client web) ───────────────────────────────────────────────────────

const ZOOM_LEAVE = ["role=button[name=/^leave$/i]", ".footer__leave-btn", "[aria-label='Leave']"];
const ZOOM_CHAT_BUTTON = ["role=button[name=/open the chat panel|^chat$/i]", "[aria-label*='chat panel' i]"];

/** https://us02web.zoom.us/j/123?pwd=abc → https://app.zoom.us/wc/join/123?pwd=abc */
export function zoomWebUrl(raw: string): string {
  const u = new URL(raw);
  const id = u.pathname.match(/\/(?:j|my|w|s)\/([^/?#]+)/)?.[1] ?? u.pathname.match(/\/wc\/(?:join\/)?(\d+)/)?.[1];
  if (!id) return raw;
  const out = new URL(`https://app.zoom.us/wc/join/${id}`);
  const pwd = u.searchParams.get("pwd");
  if (pwd) out.searchParams.set("pwd", pwd);
  return out.toString();
}

function zoomFrame(page: Page): Frame {
  return page.frames().find((f) => /\/wc\//.test(f.url()) && f !== page.mainFrame()) ?? page.mainFrame();
}

const zoom: PlatformDriver = {
  platform: "zoom",
  url: zoomWebUrl,
  frame: zoomFrame,
  async join(page, botName) {
    await page.waitForTimeout(2500);
    const f = zoomFrame(page);
    await clickAny(page, ["#onetrust-accept-btn-handler", "role=button[name=/accept cookies/i]"], 1500);
    await waitAny(f, ["#input-for-name", "input[placeholder*='name' i]", "role=button[name=/^join$/i]"], 45_000);
    await fillAny(f, ["#input-for-name", "input[placeholder*='name' i]"], botName);
    await clickAny(f, ["role=button[name=/stop video/i]", "[aria-label*='stop video' i]"], 1500);
    if (!await clickAny(f, [".preview-join-button", "role=button[name=/^join$/i]"], 5000)) throw new Error("bouton « Join » introuvable");
    await clickAny(f, ["role=button[name=/^i agree$/i]", "#wc_agree1"], 3000);
  },
  async state(page) {
    const f = zoomFrame(page);
    if (await visibleAny(f, ZOOM_LEAVE)) return "in_call";
    const text = await bodyText(f);
    if (/you have been removed|the host has removed you|meeting passcode is wrong|this meeting link is invalid/i.test(text)) return "denied";
    if (/this meeting has been ended|the meeting has ended|you have left the meeting/i.test(text)) return "ended";
    if (/please wait, the meeting host will let you in soon|waiting for the host to start|host has joined. we've let them know you're here/i.test(text)) return "waiting_room";
    return "unknown";
  },
  async afterJoin(page) {
    const f = zoomFrame(page);
    await clickAny(f, ["role=button[name=/join audio by computer/i]", "role=button[name=/^join audio$/i]"], 4000);
    await clickAny(f, ZOOM_CHAT_BUTTON, 2500);
  },
  async sendChat(page, text) {
    const f = zoomFrame(page);
    const inputs = [".chat-box__chat-textarea", "textarea[placeholder*='message' i]", "[contenteditable='true'][aria-label*='chat' i]", "[contenteditable='true']"];
    if (!await visibleAny(f, inputs)) await clickAny(f, ZOOM_CHAT_BUTTON, 2500);
    await typeAndSend(f, inputs, text);
  },
  async participantCount(page) {
    const f = zoomFrame(page);
    for (const sel of [".footer-button__number-counter", "role=button[name=/participants/i]"]) {
      try {
        const loc = f.locator(sel).first();
        if (!(await loc.isVisible())) continue;
        const n = digits(await loc.innerText()) ?? digits(await loc.getAttribute("aria-label"));
        if (n) return n;
      } catch { /* candidat suivant */ }
    }
    return null;
  },
  async leave(page) {
    const f = zoomFrame(page);
    if (await clickAny(f, ZOOM_LEAVE, 3000)) await clickAny(f, ["role=button[name=/leave meeting/i]"], 3000);
  },
  chat: {
    item: [".new-chat-message__container", ".chat-message__container"],
    author: [".chat-item__sender", ".chat-message__sender"],
    text: [".new-chat-message__text-content", ".chat-message__text-content"],
  },
  chatLimit: 1000,
};

export const DRIVERS: Partial<Record<Platform, PlatformDriver>> = { meet, teams, zoom };

export function driverFor(platform: Platform): PlatformDriver | null {
  return DRIVERS[platform] ?? null;
}

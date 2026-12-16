// La salle d'essai : parler à l'agent depuis l'application, au micro du
// navigateur, sans réunion externe ni service tiers. Sert à régler sa voix et
// son comportement, et aux petites réunions internes.
//
// Chaque navigateur ouvre /meeting/v1/room (sockets.ts) et devient un
// participant avec SON flux audio : les énoncés sont nommés sans diarisation.
//   navigateur → serveur : trames binaires PCM16 (fréquence annoncée à la
//                          connexion), {"type":"chat","text":…}
//   serveur → navigateur : trames binaires PCM16 16 kHz (la voix de l'agent),
//                          {"type":"flush"}, {"type":"chat",…}, {"type":"ended"}

import WebSocket from "ws";
import { bufferToInt16, int16ToBuffer, RATE, resample } from "../audio.ts";
import type { MeetingTransport, TransportHandlers } from "./types.ts";

interface Client { ws: WebSocket; ref: string; name: string; rate: number }

/** Sans personne dans la salle pendant ce temps, la réunion se termine. */
const EMPTY_MS = 45_000;
/** Personne n'est jamais entré : abandon. */
const NOBODY_MS = 3 * 60_000;

export class WebRoomTransport implements MeetingTransport {
  readonly kind = "web" as const;
  readonly separateStreams = true;
  readonly ref = null;
  private h: TransportHandlers | null = null;
  private clients = new Set<Client>();
  private emptyTimer: NodeJS.Timeout | null = null;
  private entered = false;
  private ended = false;

  constructor(private botName: string) {}

  async join(h: TransportHandlers): Promise<void> {
    this.h = h;
    h.onState("joining", "en attente d'un participant dans la salle d'essai");
    this.armEmpty(NOBODY_MS, "personne n'est entré dans la salle");
  }

  private armEmpty(ms: number, why: string) {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = setTimeout(() => {
      if (this.clients.size === 0 && !this.ended) {
        this.ended = true;
        this.h?.onState(this.entered ? "ended" : "failed", why);
      }
    }, ms);
    this.emptyTimer.unref?.();
  }

  /** Un navigateur entre dans la salle (socket déjà authentifiée). */
  attach(ws: WebSocket, who: { ref: string; name: string; rate: number }) {
    if (this.ended) { ws.close(4001, "réunion terminée"); return; }
    const client: Client = { ws, ...who, rate: who.rate > 0 ? who.rate : RATE };
    this.clients.add(client);
    if (this.emptyTimer) { clearTimeout(this.emptyTimer); this.emptyTimer = null; }
    this.h?.onParticipant({ ref: who.ref, name: who.name, isHost: this.clients.size === 1, event: "join" });
    if (!this.entered) { this.entered = true; this.h?.onState("in_call"); }
    ws.send(JSON.stringify({ type: "ready", bot: this.botName }));

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        const pcm = bufferToInt16(data as Buffer);
        this.h?.onAudio(client.rate === RATE ? pcm : resample(pcm, client.rate, RATE), who.ref);
        return;
      }
      let msg: { type?: string; text?: string };
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.type === "chat" && typeof msg.text === "string" && msg.text.trim()) {
        this.h?.onChat({ author: who.name, authorRef: who.ref, text: msg.text.slice(0, 4000), toAgent: true });
        // Les autres navigateurs voient le message.
        this.broadcast(JSON.stringify({ type: "chat", author: who.name, text: msg.text.slice(0, 4000) }), client);
      }
    });
    ws.on("close", () => {
      this.clients.delete(client);
      this.h?.onParticipant({ ref: who.ref, name: who.name, isHost: false, event: "leave" });
      if (this.clients.size === 0) this.armEmpty(EMPTY_MS, "salle d'essai quittée");
    });
  }

  private broadcast(payload: string | Buffer, except?: Client) {
    for (const c of this.clients) {
      if (c === except || c.ws.readyState !== WebSocket.OPEN) continue;
      try { c.ws.send(payload); } catch { /* fermée entre-temps */ }
    }
  }

  play(pcm: Int16Array): void { this.broadcast(int16ToBuffer(pcm)); }
  flush(): void { this.broadcast(JSON.stringify({ type: "flush" })); }

  async sendChat(text: string): Promise<void> {
    this.broadcast(JSON.stringify({ type: "chat", author: this.botName, text }));
  }

  async leave(): Promise<void> {
    this.ended = true;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.broadcast(JSON.stringify({ type: "ended" }));
    for (const c of this.clients) { try { c.ws.close(1000, "réunion terminée"); } catch { /* déjà fermée */ } }
    this.clients.clear();
  }
}

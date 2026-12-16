// Un transport fait entrer l'agent dans une réunion et lui en rend le son, le
// chat et les participants. Trois transports, tous gratuits :
//   browser   notre bot : un Chromium piloté qui rejoint Teams, Meet ou Zoom
//             comme un invité (transport/browser) ;
//   attendee  un Attendee auto-hébergé (open source, licence Elastic 2.0) ;
//   web       la salle d'essai de l'application (micro du navigateur).
// L'audio échangé est toujours du PCM 16 bits mono à 16 kHz.

import type { MeetingStatus, TransportKind } from "../types.ts";

export type TransportState = Extract<MeetingStatus, "joining" | "waiting_room" | "in_call" | "leaving" | "ended" | "failed">;

export interface ChatIn {
  author: string;
  authorRef: string | null;
  text: string;
  /** Message privé adressé à l'agent (et non à tous). */
  toAgent: boolean;
}

export interface TransportHandlers {
  onState(state: TransportState, detail?: string): void;
  /** L'audio de la réunion. `source` : le participant, quand le transport sépare les voix. */
  onAudio(pcm: Int16Array, source?: string): void;
  onChat(msg: ChatIn): void;
  onParticipant(p: { ref: string; name: string; isHost: boolean; event: "join" | "leave" }): void;
  /** Qui parle en ce moment : sert à nommer les énoncés quand l'audio est mêlé. */
  onSpeaking(p: { ref: string; name: string; speaking: boolean }): void;
}

export interface MeetingTransport {
  readonly kind: TransportKind;
  /** Chaque participant a son propre flux audio (pas besoin de diarisation). */
  readonly separateStreams: boolean;
  /** La référence chez le transporteur (bot Attendee), une fois connue. */
  readonly ref: string | null;
  /** Lance l'entrée ; les étapes suivantes arrivent par onState. */
  join(h: TransportHandlers): Promise<void>;
  /** Une trame de la voix de l'agent, jouée à la suite des précédentes. */
  play(pcm: Int16Array): void;
  /** Coupe ce qui reste à jouer : l'agent a été interrompu. */
  flush(): void;
  sendChat(text: string): Promise<void>;
  leave(): Promise<void>;
}

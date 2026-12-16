// La politique de parole : à chaque énoncé fini, faut-il consulter le modèle
// rapide (le « réflexe »), et pour répondre à voix haute ou dans le chat ?
//
// C'est ce qui sépare un collègue d'un bot bavard. Les règles (plan, 3.3) :
//   · observer     : ne parle jamais ; interpellé, il répond dans le chat ;
//   · on_demand    : parle quand on l'interpelle (nom, alias) ; sinon se tait ;
//   · participant  : peut aussi intervenir de lui-même, d'abord par écrit, à
//                    voix haute au tour de table, dans un budget (N par 10 min)
//                    et avec un temps de pause entre deux consultations.
//   · micro coupé (par l'app ou à la voix) : il répond par écrit.
// Le modèle garde le dernier mot : consulté, il peut encore choisir le silence.

import type { SpeakingMode } from "./types.ts";

export interface FloorInput {
  kind: "speech" | "chat";
  addressed: boolean;
  question: boolean;
  roundTable: boolean;
}

export interface FloorVerdict {
  consult: boolean;
  /** Pourquoi : tracé dans agent_meeting_events. */
  reason: string;
  /** Une intervention que personne n'a demandée (consomme le budget). */
  proactive: boolean;
  /** Le canal de la réponse s'il y en a une. */
  reply: "voice" | "chat";
}

const TEN_MIN = 10 * 60_000;
/** Entre deux consultations spontanées : le modèle n'est pas sollicité à chaque phrase. */
export const PROACTIVE_COOLDOWN_MS = 45_000;

export class Floor {
  private proactiveSpoken: number[] = [];
  private lastProactiveConsult = 0;
  private sinceLastConsult = 0;

  constructor(private opts: {
    mode: () => SpeakingMode;
    muted: () => boolean;
    proactivePer10Min: number;
    now?: () => number;
  }) {}

  private now() { return this.opts.now?.() ?? Date.now(); }

  /** Interventions spontanées encore permises dans les 10 dernières minutes. */
  budgetLeft(): number {
    const since = this.now() - TEN_MIN;
    this.proactiveSpoken = this.proactiveSpoken.filter((t) => t >= since);
    return Math.max(0, this.opts.proactivePer10Min - this.proactiveSpoken.length);
  }

  /** L'agent est intervenu de lui-même (après coup : le modèle a choisi de parler). */
  noteProactive(): void {
    this.proactiveSpoken.push(this.now());
  }

  decide(input: FloorInput): FloorVerdict {
    const mode = this.opts.mode();
    const muted = this.opts.muted();
    this.sinceLastConsult++;

    if (input.addressed) {
      this.sinceLastConsult = 0;
      if (input.kind === "chat") return { consult: true, reason: "interpellé dans le chat", proactive: false, reply: "chat" };
      if (mode === "observer") return { consult: true, reason: "interpellé, en observateur : réponse écrite", proactive: false, reply: "chat" };
      if (muted) return { consult: true, reason: "interpellé, micro coupé : réponse écrite", proactive: false, reply: "chat" };
      return { consult: true, reason: "interpellé", proactive: false, reply: "voice" };
    }

    if (mode !== "participant") return { consult: false, reason: "pas interpellé", proactive: false, reply: "chat" };
    if (this.budgetLeft() <= 0) return { consult: false, reason: "budget d'interventions spontanées épuisé", proactive: true, reply: "chat" };
    const now = this.now();
    if (now - this.lastProactiveConsult < PROACTIVE_COOLDOWN_MS) {
      return { consult: false, reason: "pause entre deux interventions spontanées", proactive: true, reply: "chat" };
    }
    // Un moment qui appelle un avis : un tour de table, une question restée
    // ouverte, ou un long échange sans lui (toutes les 6 interventions).
    const moment = input.roundTable ? "tour de table" : input.question ? "question ouverte" : this.sinceLastConsult >= 6 ? "échange en cours" : null;
    if (!moment) return { consult: false, reason: "rien qui appelle un avis", proactive: true, reply: "chat" };
    this.lastProactiveConsult = now;
    this.sinceLastConsult = 0;
    const voice = input.kind === "speech" && input.roundTable && !muted;
    return { consult: true, reason: `spontané : ${moment}`, proactive: true, reply: voice ? "voice" : "chat" };
  }
}

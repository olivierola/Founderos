import { en } from "./en";
import { fr } from "./fr";

export const messages = { fr, en } as const;
export type Lang = keyof typeof messages;
export type MessageKey = keyof typeof fr;

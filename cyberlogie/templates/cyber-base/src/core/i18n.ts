// NOYAU VERROUILLÉ. Les langues : français et anglais. Les textes sont dans
// src/messages/<langue>.ts ; la langue vient du cookie « lang », sinon du navigateur.
import { cookies, headers } from "next/headers";
import { messages, type Lang, type MessageKey } from "../messages";

export async function currentLang(): Promise<Lang> {
  const c = (await cookies()).get("lang")?.value;
  if (c === "fr" || c === "en") return c;
  const accept = (await headers()).get("accept-language") ?? "";
  return accept.toLowerCase().startsWith("en") ? "en" : "fr";
}

export function translate(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const text = messages[lang][key] ?? messages.fr[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

/** La fonction de traduction de la requête. */
export async function getT() {
  const lang = await currentLang();
  return (key: MessageKey, vars?: Record<string, string | number>) => translate(lang, key, vars);
}

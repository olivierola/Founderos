// Le durcissement d'un environnement qui tourne : Cyberlogie appelle sa page
// d'accueil et lit ce que voit un navigateur (en-têtes de sécurité, cookies,
// HTTPS, signature du serveur). Chaque contrôle dit quoi corriger : un agent
// peut s'en charger depuis l'onglet Posture.

import { envPort } from "./envs.ts";
import { getEnv } from "./store.ts";

export type CheckStatus = "pass" | "warn" | "fail" | "na";
export interface HardeningCheck { id: string; label: string; status: CheckStatus; value: string | null; advice: string; weight: number }

export async function hardening(envId: string) {
  const env = await getEnv(envId);
  const port = envPort(env.id);
  const publicUrl = env.url?.replace(/\/$/, "") ?? null;
  const base = port ? `http://127.0.0.1:${port}` : publicUrl;
  if (!base || env.status !== "running") throw new Error("l'environnement ne tourne pas : démarrez-le pour le contrôler");
  const started = Date.now();
  const r = await fetch(`${base}/`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const ms = Date.now() - started;
  const h = r.headers;
  const https = (publicUrl ?? "").startsWith("https://");
  const preview = env.kind === "preview";
  const csp = h.get("content-security-policy");
  const cspRo = h.get("content-security-policy-report-only");
  const hsts = h.get("strict-transport-security");
  const frame = h.get("x-frame-options");
  const cookies = typeof (h as Headers & { getSetCookie?: () => string[] }).getSetCookie === "function" ? (h as Headers & { getSetCookie: () => string[] }).getSetCookie() : [];
  const powered = h.get("x-powered-by");
  const server = h.get("server");

  const checks: HardeningCheck[] = [
    {
      id: "https", label: "HTTPS", weight: 3,
      status: https ? "pass" : env.kind === "production" ? "fail" : "na",
      value: publicUrl, advice: "La production doit être servie en HTTPS : posez un domaine vérifié (Livrer › Domaines) derrière le routeur TLS.",
    },
    {
      id: "hsts", label: "Strict-Transport-Security", weight: 2,
      status: !https ? "na" : !hsts ? "fail" : Number(hsts.match(/max-age=(\d+)/)?.[1] ?? 0) >= 15_552_000 ? "pass" : "warn",
      value: hsts, advice: "Ajouter « Strict-Transport-Security: max-age=31536000; includeSubDomains » dans les en-têtes de next.config.",
    },
    {
      id: "csp", label: "Content-Security-Policy", weight: 3,
      status: csp ? (/unsafe-eval/.test(csp) && env.kind === "production" ? "warn" : "pass") : cspRo ? "warn" : "fail",
      value: csp ?? cspRo, advice: "Définir une politique de contenu (default-src 'self', script-src avec nonce) dans le middleware ou next.config ; commencer en Report-Only.",
    },
    {
      id: "frame", label: "Protection contre le clickjacking", weight: 2,
      status: preview ? "na" : frame || /frame-ancestors/.test(csp ?? "") ? "pass" : "fail",
      value: frame ?? (csp?.match(/frame-ancestors[^;]*/)?.[0] ?? null),
      advice: preview ? "L'aperçu s'affiche dans le Studio : il reste intégrable." : "Ajouter « X-Frame-Options: DENY » ou « frame-ancestors 'none' » dans la CSP (hors aperçu).",
    },
    {
      id: "nosniff", label: "X-Content-Type-Options", weight: 1,
      status: (h.get("x-content-type-options") ?? "").toLowerCase() === "nosniff" ? "pass" : "fail",
      value: h.get("x-content-type-options"), advice: "Ajouter « X-Content-Type-Options: nosniff ».",
    },
    {
      id: "referrer", label: "Referrer-Policy", weight: 1,
      status: h.get("referrer-policy") ? "pass" : "warn",
      value: h.get("referrer-policy"), advice: "Ajouter « Referrer-Policy: strict-origin-when-cross-origin ».",
    },
    {
      id: "permissions", label: "Permissions-Policy", weight: 1,
      status: h.get("permissions-policy") ? "pass" : "warn",
      value: h.get("permissions-policy"), advice: "Restreindre caméra, micro et géolocalisation : « Permissions-Policy: camera=(), microphone=(), geolocation=() ».",
    },
    {
      id: "fingerprint", label: "Signature du serveur", weight: 1,
      status: powered || /\d/.test(server ?? "") ? "warn" : "pass",
      value: [powered && `X-Powered-By: ${powered}`, server && `Server: ${server}`].filter(Boolean).join(" · ") || null,
      advice: "Masquer la technologie : « poweredByHeader: false » dans next.config.",
    },
  ];
  if (cookies.length) {
    const weak = cookies.filter((c) => !/;\s*httponly/i.test(c) || !/;\s*samesite=/i.test(c) || (https && !/;\s*secure/i.test(c)));
    checks.push({
      id: "cookies", label: "Cookies", weight: 2,
      status: weak.length ? "fail" : "pass",
      value: `${cookies.length} cookie(s)${weak.length ? `, ${weak.length} sans HttpOnly, SameSite ou Secure` : ""}`,
      advice: "Les cookies de session doivent porter HttpOnly, SameSite=Lax (ou Strict) et Secure en HTTPS.",
    });
  }
  const scored = checks.filter((c) => c.status !== "na");
  const max = scored.reduce((n, c) => n + c.weight, 0);
  const got = scored.reduce((n, c) => n + (c.status === "pass" ? c.weight : c.status === "warn" ? c.weight / 2 : 0), 0);
  return { env: env.name, url: publicUrl ?? base, status: r.status, ms, score: max ? Math.round((got / max) * 100) : null, checks, checked_at: new Date().toISOString() };
}

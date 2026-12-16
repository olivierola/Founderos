// Le coffre des secrets d'une application : une matrice clé × environnement
// lue depuis cyber.yaml (obligatoires, optionnelles, secrètes) et les variables
// posées. Pour chaque case : posée ici, héritée de « tous », générée par
// Cyberlogie, automatique, ou manquante ; avec son âge (rotation).
// Les valeurs secrètes ne quittent jamais le backend.

import { randomBytes } from "node:crypto";
import { appPaths } from "./config.ts";
import { readManifest } from "./manifest.ts";
import { admin, getApp, getEnv, listEnvs } from "./store.ts";
import { setVar, SYSTEM_KEYS } from "./vars.ts";

/** Générés par Cyberlogie à la création d'un environnement : ils se renouvellent ici. */
export const GENERATED = new Set(["BETTER_AUTH_SECRET", "CYBER_ADMIN_TOKEN", "CRON_SECRET"]);
/** Posées automatiquement quand elles manquent (base PGlite locale, URL du routeur). */
const AUTO = new Set(["DATABASE_URL", "APP_URL"]);

const ABOUT: Record<string, string> = {
  BETTER_AUTH_SECRET: "Signe les sessions. La renouveler déconnecte tout le monde.",
  CYBER_ADMIN_TOKEN: "Laisse Cyberlogie lire la base et administrer le SaaS.",
  CRON_SECRET: "Protège les tâches planifiées.",
  DATABASE_URL: "La base Postgres. Sans elle, une base PGlite locale.",
  APP_URL: "L'adresse publique de l'application.",
  STRIPE_SECRET_KEY: "Paiements : clé secrète Stripe (sk_live_ en production).",
  STRIPE_WEBHOOK_SECRET: "Paiements : signature des événements Stripe.",
  STRIPE_PRICE_PRO: "Le prix Stripe du plan Pro.",
  STRIPE_PRICE_BUSINESS: "Le prix Stripe du plan Business.",
  SMTP_URL: "L'envoi des e-mails (smtp://utilisateur:motdepasse@hote:587).",
  MAIL_FROM: "L'expéditeur des e-mails.",
  STORAGE_DIR: "Le dossier des fichiers (sans S3).",
  S3_ENDPOINT: "Stockage S3 : l'adresse du service.",
  S3_BUCKET: "Stockage S3 : le bucket.",
  S3_ACCESS_KEY_ID: "Stockage S3 : l'identifiant d'accès.",
  S3_SECRET_ACCESS_KEY: "Stockage S3 : la clé secrète.",
};

export type CellState = "env" | "global" | "generated" | "auto" | "missing";
interface VarLite { id: string; environment_id: string | null; key: string; is_secret: boolean; updated_at: string; updated_by: string | null }

export async function secretsMatrix(appId: string) {
  const app = await getApp(appId);
  const manifest = await readManifest(appPaths(app.id).repo).catch(() => null);
  const envs = await listEnvs(app.id);
  const { data, error } = await admin().from("cl_env_vars").select("id, environment_id, key, is_secret, updated_at, updated_by").eq("app_id", app.id);
  if (error) throw new Error(error.message);
  const vars = (data ?? []) as VarLite[];
  const required = new Set(manifest?.env.required ?? []);
  const optional = new Set(manifest?.env.optional ?? []);
  const secret = new Set(manifest?.env.secret ?? []);
  const keys = [...new Set([...required, ...GENERATED, ...optional, ...vars.map((v) => v.key)])].filter((k) => !SYSTEM_KEYS.has(k) || AUTO.has(k));

  const people = [...new Set(vars.map((v) => v.updated_by).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (people.length) {
    const { data: prof } = await admin().from("profiles").select("id, full_name, email").in("id", people);
    for (const p of (prof ?? []) as Array<{ id: string; full_name?: string | null; email?: string | null }>) names.set(p.id, p.full_name || p.email || "");
  }
  const age = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

  const rows = keys.map((key) => {
    const global = vars.find((v) => v.key === key && v.environment_id === null) ?? null;
    const cells = Object.fromEntries(envs.map((e) => {
      const own = vars.find((v) => v.key === key && v.environment_id === e.id);
      const pick = own ?? global;
      const state: CellState = own ? (GENERATED.has(key) ? "generated" : "env") : global ? "global" : AUTO.has(key) ? "auto" : "missing";
      return [e.id, { state, var_id: own?.id ?? null, updated_at: pick?.updated_at ?? null, age_days: pick ? age(pick.updated_at) : null, by: pick?.updated_by ? names.get(pick.updated_by) ?? null : null }];
    }));
    return {
      key, about: ABOUT[key] ?? null,
      kind: required.has(key) ? "required" : GENERATED.has(key) ? "generated" : optional.has(key) ? "optional" : "custom",
      secret: secret.has(key) || GENERATED.has(key) || vars.some((v) => v.key === key && v.is_secret),
      generated: GENERATED.has(key), auto: AUTO.has(key),
      global: global ? { var_id: global.id, updated_at: global.updated_at, age_days: age(global.updated_at) } : null,
      cells,
    };
  });
  const order = { required: 0, generated: 1, optional: 2, custom: 3 };
  rows.sort((a, b) => order[a.kind as keyof typeof order] - order[b.kind as keyof typeof order] || a.key.localeCompare(b.key));

  const prod = envs.find((e) => e.kind === "production");
  const { data: scan } = await admin().from("cl_scans").select("findings, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const leaks = (((scan as { findings?: Array<{ check: string; title: string; file?: string }> } | null)?.findings) ?? []).filter((f) => f.check === "secrets");
  return {
    envs: envs.map((e) => ({ id: e.id, name: e.name, kind: e.kind, status: e.status })),
    rows,
    stats: {
      total: vars.length,
      missing_production: prod ? rows.filter((r) => r.kind === "required" && r.cells[prod.id]?.state === "missing").length : 0,
      stale: rows.filter((r) => r.secret && Object.values(r.cells).some((c) => (c.age_days ?? 0) > 90)).length,
      leaks: leaks.length,
    },
    leaks: leaks.map((l) => ({ title: l.title, file: l.file ?? null })),
    last_scan: (scan as { created_at?: string } | null)?.created_at ?? null,
  };
}

/** Renouvelle un secret généré par Cyberlogie pour un environnement. Effet au prochain démarrage ou déploiement. */
export async function rotateSecret(appId: string, key: string, environmentId: string, userId: string) {
  if (!GENERATED.has(key)) throw new Error(`${key} ne se renouvelle pas ici : posez une nouvelle valeur`);
  const env = await getEnv(environmentId);
  if (env.app_id !== appId) throw new Error("environnement d'une autre application");
  await setVar(appId, env.id, key, randomBytes(32).toString("base64url"), true, userId);
  return { rotated: key, environment: env.name, running: env.status === "running" };
}

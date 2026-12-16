// NOYAU VERROUILLÉ. Les variables d'environnement, lues une fois et validées.
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().default("pglite://.data/db"),
  BETTER_AUTH_SECRET: z.string().min(16).default("dev-secret-change-me-dev-secret-change-me"),
  APP_URL: z.string().default("http://localhost:3000"),
  APP_NAME: z.string().default("Cyber App"),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_PRO: z.string().optional(),
  STRIPE_PRICE_BUSINESS: z.string().optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default("Cyber App <noreply@example.com>"),
  STORAGE_DIR: z.string().default(".data/storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("gra"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  // D'autres origines permises pour l'auth (domaines personnalisés), séparées par des virgules.
  TRUSTED_ORIGINS: z.string().optional(),
  // Ouvre /api/cyber-admin à Cyberlogie (onglet Base de données). Vide : fermé.
  CYBER_ADMIN_TOKEN: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Les variables, vides comptées comme absentes. */
export function env(): Env {
  if (cached) return cached;
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = schema.parse(raw);
  if (parsed.NODE_ENV === "production" && parsed.BETTER_AUTH_SECRET.startsWith("dev-secret")) {
    throw new Error("BETTER_AUTH_SECRET doit être défini en production");
  }
  cached = parsed;
  return cached;
}

/** Pour les tests : relire l'environnement. */
export function resetEnv() {
  cached = null;
}

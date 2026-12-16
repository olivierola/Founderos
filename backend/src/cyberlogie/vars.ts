// Les variables d'environnement des applications : chiffrées en base
// (_shared/crypto.ts), montrées masquées dans l'app, jamais aux agents.
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "../edge/_shared/crypto.ts";
import { admin } from "./store.ts";

export interface VarRow { id: string; app_id: string; environment_id: string | null; key: string; value_ciphertext: string; value_iv: string; is_secret: boolean; updated_at: string }

export const KEY_RE = /^[A-Z][A-Z0-9_]*$/;

/** Variables posées par Cyberlogie lui-même (non modifiables). */
export const SYSTEM_KEYS = new Set(["PORT", "APP_URL", "TRUSTED_ORIGINS", "NEXT_DIST_DIR", "NODE_ENV"]);

export async function setVar(appId: string, environmentId: string | null, key: string, value: string, isSecret: boolean, userId: string | null) {
  if (!KEY_RE.test(key)) throw new Error("Nom de variable : majuscules, chiffres et _ (ex. STRIPE_SECRET_KEY)");
  if (SYSTEM_KEYS.has(key)) throw new Error(`${key} est posée par Cyberlogie`);
  const { ciphertext, iv } = await encryptSecret(value);
  let q = admin().from("cl_env_vars").select("id").eq("app_id", appId).eq("key", key);
  q = environmentId ? q.eq("environment_id", environmentId) : q.is("environment_id", null);
  const { data: existing } = await q.maybeSingle();
  const values = { value_ciphertext: ciphertext, value_iv: iv, is_secret: isSecret, updated_by: userId, updated_at: new Date().toISOString() };
  const { error } = existing
    ? await admin().from("cl_env_vars").update(values).eq("id", (existing as { id: string }).id)
    : await admin().from("cl_env_vars").insert({ app_id: appId, environment_id: environmentId, key, ...values });
  if (error) throw new Error(error.message);
}

export async function deleteVar(appId: string, id: string) {
  const { error } = await admin().from("cl_env_vars").delete().eq("id", id).eq("app_id", appId);
  if (error) throw new Error(error.message);
}

/** Pour l'app : les valeurs non secrètes en clair, les secrètes masquées. */
export async function listVars(appId: string) {
  const { data, error } = await admin().from("cl_env_vars").select("*").eq("app_id", appId).order("key");
  if (error) throw new Error(error.message);
  const out = [];
  for (const v of (data ?? []) as VarRow[]) {
    let value: string | null = null;
    if (!v.is_secret) value = await decryptSecret(v.value_ciphertext, v.value_iv).catch(() => null);
    out.push({ id: v.id, environment_id: v.environment_id, key: v.key, is_secret: v.is_secret, value, updated_at: v.updated_at });
  }
  return out;
}

/** Les variables d'un environnement, en clair : les communes, puis celles de l'environnement. */
export async function resolveVars(appId: string, environmentId: string | null): Promise<Record<string, string>> {
  const { data, error } = await admin().from("cl_env_vars").select("*").eq("app_id", appId);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as VarRow[];
  const out: Record<string, string> = {};
  const ordered = [...rows.filter((r) => r.environment_id === null), ...(environmentId ? rows.filter((r) => r.environment_id === environmentId) : [])];
  for (const v of ordered) out[v.key] = await decryptSecret(v.value_ciphertext, v.value_iv);
  return out;
}

/** Les secrets propres à un environnement, créés avec lui. */
export async function seedEnvSecrets(appId: string, environmentId: string) {
  const gen = () => randomBytes(32).toString("base64url");
  await setVar(appId, environmentId, "BETTER_AUTH_SECRET", gen(), true, null);
  await setVar(appId, environmentId, "CYBER_ADMIN_TOKEN", gen(), true, null);
  await setVar(appId, environmentId, "CRON_SECRET", gen(), true, null);
}

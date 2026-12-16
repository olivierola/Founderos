// Business : ce que l'application produite vend et à qui. Les chiffres sont lus
// dans la base de l'environnement (requêtes en lecture seule par le noyau du
// template), les plans dans cyber.yaml (billing), la configuration de Stripe
// dans les variables de l'environnement (jamais leurs valeurs).

import { appPaths, envUrl } from "./config.ts";
import { dbCall } from "./dbadmin.ts";
import { readManifest } from "./manifest.ts";
import { getApp, getEnv } from "./store.ts";
import { resolveVars } from "./vars.ts";

type Rows = { rows: Array<Record<string, unknown>> };
const query = async (envId: string, sql: string): Promise<Array<Record<string, unknown>>> => ((await dbCall(envId, { op: "query", sql })) as Rows).rows ?? [];
const num = (v: unknown) => Number(v ?? 0) || 0;
/** Un littéral SQL sûr pour une recherche (lettres, chiffres, @ . - _ et espaces). */
const like = (s: string) => `'%${s.replace(/[^\p{L}\p{N}@._ -]/gu, "").slice(0, 80).replace(/'/g, "''")}%'`;

export async function revenue(envId: string) {
  const env = await getEnv(envId);
  const app = await getApp(env.app_id);
  const manifest = await readManifest(appPaths(app.id).repo);
  const [users, orgs, subs, signups] = await Promise.all([
    query(envId, `select count(*)::int as n, count(*) filter (where created_at > now() - interval '30 days')::int as new30, count(*) filter (where banned)::int as banned from "user"`),
    query(envId, `select count(*)::int as n from organization`),
    query(envId, `select plan, status, count(*)::int as n, count(*) filter (where cancel_at_period_end)::int as cancelling from subscription group by plan, status`),
    query(envId, `select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as d, count(*)::int as n from "user" where created_at > now() - interval '30 days' group by 1 order by 1`),
  ]);
  const price = new Map(manifest.billing.plans.map((p) => [p.id, p.price_monthly]));
  const paying = subs.filter((s) => ["active", "trialing"].includes(String(s.status)) && (price.get(String(s.plan)) ?? 0) > 0);
  const byPlan = manifest.billing.plans.map((p) => {
    const rows = subs.filter((s) => String(s.plan) === p.id && ["active", "trialing", "past_due"].includes(String(s.status)));
    return { id: p.id, name: p.name, price_monthly: p.price_monthly, organizations: rows.reduce((a, r) => a + num(r.n), 0), mrr: rows.filter((r) => String(r.status) !== "past_due").reduce((a, r) => a + num(r.n), 0) * p.price_monthly };
  });
  const orgCount = num(orgs[0]?.n);
  const subscribed = byPlan.reduce((a, p) => a + p.organizations, 0);
  // Une organisation sans ligne d'abonnement est sur le plan gratuit.
  const free = byPlan.find((p) => p.price_monthly === 0);
  if (free) free.organizations += Math.max(0, orgCount - subscribed);
  return {
    currency: manifest.billing.currency,
    mrr: byPlan.reduce((a, p) => a + p.mrr, 0),
    paying: paying.reduce((a, r) => a + num(r.n), 0),
    past_due: subs.filter((s) => String(s.status) === "past_due").reduce((a, r) => a + num(r.n), 0),
    cancelling: subs.reduce((a, r) => a + num(r.cancelling), 0),
    users: { total: num(users[0]?.n), new30: num(users[0]?.new30), banned: num(users[0]?.banned) },
    organizations: orgCount,
    plans: byPlan,
    signups: signups.map((s) => ({ day: String(s.d), count: num(s.n) })),
  };
}

export async function customers(envId: string, search = "") {
  const where = search.trim() ? ` where o.name ilike ${like(search)} or o.slug ilike ${like(search)}` : "";
  const uwhere = search.trim() ? ` where name ilike ${like(search)} or email ilike ${like(search)}` : "";
  const [organizations, users] = await Promise.all([
    query(envId, `select o.id, o.name, o.slug, o.created_at, coalesce(s.plan, 'free') as plan, coalesce(s.status, 'active') as status, s.current_period_end, s.cancel_at_period_end, (select count(*)::int from member m where m.organization_id = o.id) as members from organization o left join subscription s on s.organization_id = o.id${where} order by o.created_at desc limit 200`),
    query(envId, `select id, name, email, created_at, role, banned, email_verified from "user"${uwhere} order by created_at desc limit 200`),
  ]);
  return { organizations, users };
}

/** Une action d'administration (Cyber Base 1.1.0 et plus). */
export async function customerAction(envId: string, body: { action: string; user_id?: string; organization_id?: string; plan?: string; reason?: string }) {
  if (!["user_ban", "user_unban", "set_plan"].includes(body.action)) throw new Error("action inconnue");
  try {
    return await dbCall(envId, { op: "admin", ...body });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/op inconnue/i.test(msg)) throw new Error("Cette action demande Cyber Base 1.1.0 : mettez l'application à jour (Réglages › Application).");
    throw e;
  }
}

/** La configuration de Stripe d'un environnement, sans les valeurs. */
export async function stripeSetup(envId: string) {
  const env = await getEnv(envId);
  const app = await getApp(env.app_id);
  const manifest = await readManifest(appPaths(app.id).repo);
  const vars = await resolveVars(app.id, env.id);
  const key = vars.STRIPE_SECRET_KEY ?? "";
  const base = env.url?.startsWith("https://") ? env.url : envUrl(app.slug, env.name);
  return {
    mode: key.startsWith("sk_live_") ? "live" : key.startsWith("sk_test_") ? "test" : key ? "unknown" : null,
    secret_key: !!key,
    webhook_secret: !!vars.STRIPE_WEBHOOK_SECRET,
    webhook_url: `${base.replace(/\/$/, "")}/api/stripe/webhook`,
    prices: manifest.billing.plans.filter((p) => p.price_monthly > 0).map((p) => ({ plan: p.id, name: p.name, key: `STRIPE_PRICE_${p.id.toUpperCase()}`, set: !!vars[`STRIPE_PRICE_${p.id.toUpperCase()}`] })),
  };
}

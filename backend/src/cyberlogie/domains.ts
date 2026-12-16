// Les domaines d'un environnement. En local, un nom en .localhost est vérifié
// d'office. Ailleurs : un enregistrement TXT _cyber-challenge.<domaine> qui porte
// le jeton, ou un CNAME vers l'adresse de l'environnement (CYBERLOGIE_PUBLIC_DOMAIN).
import { randomBytes } from "node:crypto";
import { promises as dns } from "node:dns";
import { cfg, envHost } from "./config.ts";
import { setAlias } from "./proxy.ts";
import { admin, getApp, getEnv, insert } from "./store.ts";

export interface DomainRow { id: string; app_id: string; environment_id: string; hostname: string; status: "pending" | "verified" | "failed"; verification_token: string; verified_at: string | null; last_error: string | null; created_at: string }

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export async function addDomain(appId: string, environmentId: string, hostname: string): Promise<DomainRow> {
  const host = hostname.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!HOST_RE.test(host)) throw new Error("nom de domaine invalide");
  const env = await getEnv(environmentId);
  if (env.app_id !== appId) throw new Error("environnement d'une autre application");
  const local = host.endsWith(".localhost");
  const row = await insert<DomainRow>("cl_domains", {
    app_id: appId, environment_id: environmentId, hostname: host, verification_token: `cyber-${randomBytes(12).toString("hex")}`,
    status: local ? "verified" : "pending", verified_at: local ? new Date().toISOString() : null,
  });
  if (local) await routeDomain(row);
  return row;
}

async function routeDomain(d: DomainRow) {
  const env = await getEnv(d.environment_id);
  const app = await getApp(env.app_id);
  setAlias(d.hostname, envHost(app.slug, env.name));
}

export async function verifyDomain(id: string): Promise<DomainRow> {
  const { data } = await admin().from("cl_domains").select("*").eq("id", id).maybeSingle();
  const d = data as DomainRow | null;
  if (!d) throw new Error("domaine introuvable");
  const env = await getEnv(d.environment_id);
  const app = await getApp(env.app_id);
  let ok = d.hostname.endsWith(".localhost");
  let error: string | null = null;
  if (!ok) {
    try {
      const txt = (await dns.resolveTxt(`_cyber-challenge.${d.hostname}`)).map((r) => r.join(""));
      ok = txt.includes(d.verification_token);
    } catch (e) { error = `TXT : ${(e as NodeJS.ErrnoException).code ?? String(e)}`; }
    const pub = process.env.CYBERLOGIE_PUBLIC_DOMAIN;
    if (!ok && pub) {
      try {
        const cname = await dns.resolveCname(d.hostname);
        ok = cname.some((c) => c.replace(/\.$/, "") === `${env.name}--${app.slug}.${pub}`);
      } catch (e) { error = `${error ? `${error} ; ` : ""}CNAME : ${(e as NodeJS.ErrnoException).code ?? String(e)}`; }
    }
  }
  await admin().from("cl_domains").update({ status: ok ? "verified" : "failed", verified_at: ok ? new Date().toISOString() : null, last_error: ok ? null : error ?? "jeton absent" }).eq("id", d.id);
  if (ok) await routeDomain(d);
  const { data: after } = await admin().from("cl_domains").select("*").eq("id", d.id).single();
  return after as DomainRow;
}

export async function removeDomain(appId: string, id: string) {
  const { data } = await admin().from("cl_domains").select("hostname").eq("id", id).eq("app_id", appId).maybeSingle();
  if (data) setAlias((data as { hostname: string }).hostname, null);
  await admin().from("cl_domains").delete().eq("id", id).eq("app_id", appId);
}

/** Au démarrage : les domaines vérifiés reprennent leur route. */
export async function restoreDomainRoutes() {
  const { data } = await admin().from("cl_domains").select("*").eq("status", "verified");
  for (const d of (data ?? []) as DomainRow[]) await routeDomain(d).catch(() => {});
}

export const dnsInstructions = (d: DomainRow) => ({
  txt: { name: `_cyber-challenge.${d.hostname}`, value: d.verification_token },
  cname: process.env.CYBERLOGIE_PUBLIC_DOMAIN ? { name: d.hostname, value: `<env>--<app>.${process.env.CYBERLOGIE_PUBLIC_DOMAIN}` } : null,
  local: d.hostname.endsWith(".localhost") ? `http://${d.hostname}:${cfg.proxyPort()}` : null,
});

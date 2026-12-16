import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getAuth } from "@/core/auth";
import { createApiKey, revokeApiKey, verifyApiKey } from "@/core/api-keys";
import { currentPlan } from "@/core/billing";
import { auditLog, member } from "@/core/db/schema";
import { isEnabled, setFlag } from "@/core/flags";
import { enqueue, registerJob, runDueJobs } from "@/core/jobs";
import { can } from "@/core/permissions";
import { sign } from "@/core/webhooks";
import { freshDb } from "./setup";

let ctx: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { ctx = await freshDb(); });
afterAll(async () => { await ctx.close(); });

describe("le socle", () => {
  it("inscrit une personne, crée son organisation, et en fait la propriétaire", async () => {
    const auth = getAuth();
    const res = await auth.api.signUpEmail({ body: { email: "ada@example.com", password: "motdepasse-sur", name: "Ada" }, asResponse: true });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    const headers = new Headers({ cookie: cookie.split(";")[0] });
    const org = await auth.api.createOrganization({ body: { name: "Acme", slug: "acme" }, headers });
    expect(org?.slug).toBe("acme");
    const rows = await ctx.db.select().from(member).where(eq(member.organizationId, org!.id));
    expect(rows[0]?.role).toBe("owner");
    const logs = await ctx.db.select().from(auditLog).where(eq(auditLog.action, "user.signup"));
    expect(logs.length).toBe(1);
    expect((await currentPlan(org!.id)).id).toBe("free");
  });

  it("vérifie puis refuse une clé d'API révoquée", async () => {
    const [org] = await ctx.db.select().from(member).limit(1);
    const { id, secret } = await createApiKey(org!.organizationId, "test", null);
    const req = () => new Request("http://x/api/v1/me", { headers: { authorization: `Bearer ${secret}` } });
    expect((await verifyApiKey(req()))?.organizationId).toBe(org!.organizationId);
    await revokeApiKey(org!.organizationId, id);
    expect(await verifyApiKey(req())).toBeNull();
  });

  it("tient les rôles", () => {
    expect(can("owner", "billing.manage")).toBe(true);
    expect(can("member", "billing.manage")).toBe(false);
    expect(can("member", "notes.create")).toBe(true);
  });

  it("allume un drapeau pour une organisation seulement", async () => {
    await setFlag("beta", false, ["org_a"]);
    expect(await isEnabled("beta", "org_a")).toBe(true);
    expect(await isEnabled("beta", "org_b")).toBe(false);
  });

  it("exécute les tâches de fond et relance celles qui échouent", async () => {
    let ran = 0;
    registerJob("test.ok", async () => { ran++; });
    registerJob("test.ko", async () => { throw new Error("boum"); });
    await enqueue("test.ok");
    await enqueue("test.ko");
    const r = await runDueJobs();
    expect(r).toEqual({ done: 1, failed: 1 });
    expect(ran).toBe(1);
  });

  it("signe les webhooks", () => {
    expect(sign("s", "{}", 1)).toMatch(/^t=1,v1=[0-9a-f]{64}$/);
  });
});

describe("l'administration par Cyberlogie", () => {
  it("liste les tables et refuse d'écrire", async () => {
    const { listTables, readOnlyQuery } = await import("@/core/cyber-admin");
    const tables = await listTables();
    expect(tables.find((t) => t.name === "user")?.rows).toBe(1);
    const r = await readOnlyQuery("select count(*)::int as n from organization");
    expect(r.rows[0]?.n).toBe(1);
    await expect(readOnlyQuery("delete from organization")).rejects.toThrow();
    await expect(readOnlyQuery("select 1; select 2")).rejects.toThrow();
  });
});

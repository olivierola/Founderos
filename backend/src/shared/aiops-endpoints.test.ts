// Les modèles enregistrés dans AI Ops : ce que la plateforme conclut d'un
// endpoint compatible OpenAI, en particulier d'un serveur local (LM Studio,
// Ollama, llama.cpp, vLLM) qu'elle ne peut pas joindre elle-même.

import "../test-env.ts";

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it, after } from "node:test";

const { cloudEndpointState, isLocalBaseUrl } = await import("../edge/aiops-infra/index.ts");

/** Un faux serveur local compatible OpenAI, qui liste deux modèles. */
function serveModels(models: string[]): Promise<{ baseUrl: string; server: Server }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if ((req.url ?? "").endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
        return;
      }
      res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ baseUrl: `http://127.0.0.1:${port}/v1`, server });
    });
  });
}

/** Un port fermé : l'adresse est locale, personne n'écoute. */
async function closedLocalUrl(): Promise<string> {
  const { baseUrl, server } = await serveModels([]);
  await new Promise<void>((r) => server.close(() => r()));
  return baseUrl;
}

const servers: Server[] = [];
after(() => { for (const s of servers) s.close(); });

describe("adresses locales", () => {
  it("reconnaît la boucle locale, les plages privées et les noms internes", () => {
    for (const u of ["http://localhost:1234/v1", "http://127.0.0.1:11434/v1", "http://192.168.1.40:8000/v1",
      "http://10.0.0.5:8080/v1", "http://172.20.3.4:8000/v1", "http://gpu.interne.local:8000/v1"]) {
      assert.equal(isLocalBaseUrl(u), true, u);
    }
  });
  it("laisse passer les endpoints publics", () => {
    for (const u of ["https://api.openai.com/v1", "https://api.runpod.ai/v2/abc/openai/v1",
      "https://pod-8000.proxy.runpod.net/v1", "http://172.32.3.4:8000/v1"]) {
      assert.equal(isLocalBaseUrl(u), false, u);
    }
  });
});

describe("l'état d'un endpoint enregistré", () => {
  it("un serveur local joignable depuis la plateforme est connecté, avec ses modèles", async () => {
    const { baseUrl, server } = await serveModels(["qwen3-8b", "llama3.1:8b"]);
    servers.push(server);
    const st = await cloudEndpointState({ base: baseUrl, apiKey: "", manual: [], local: true });
    assert.equal(st.status, "connected");
    assert.equal(st.detail, null);
    assert.deepEqual(st.metadata.models, ["qwen3-8b", "llama3.1:8b"]);
    assert.equal(st.metadata.reachable_from_platform, true);
  });

  it("un serveur local vu par le navigateur seul : ligne gardée, modèles gardés, statut honnête", async () => {
    const base = await closedLocalUrl();
    const st = await cloudEndpointState({
      base, apiKey: "", manual: [], local: true,
      browser: { ok: true, models: ["qwen3-8b"] },
    });
    assert.equal(st.status, "error");
    assert.deepEqual(st.metadata.models, ["qwen3-8b"]);
    assert.equal(st.metadata.reachable_from_platform, false);
    assert.equal(st.metadata.browser_ok, true);
    assert.match(String(st.detail), /depuis votre poste/);
  });

  it("un serveur local que personne n'a joint garde les modèles saisis à la main", async () => {
    const base = await closedLocalUrl();
    const st = await cloudEndpointState({ base, apiKey: "", manual: ["mon-modele"], local: true });
    assert.equal(st.status, "error");
    assert.deepEqual(st.metadata.models, ["mon-modele"]);
    assert.match(String(st.detail), /Démarrez le serveur/);
  });

  it("un endpoint public injoignable reste une erreur de connexion", async () => {
    await assert.rejects(() => cloudEndpointState({
      base: "https://endpoint-qui-nexiste-pas.founderos.invalid/v1", apiKey: "k", manual: [], local: false,
    }));
  });

  it("sans base_url, rien à tester", async () => {
    await assert.rejects(() => cloudEndpointState({ base: "", apiKey: "", manual: [], local: false }), /base_url/);
  });
});

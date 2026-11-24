// Le classement des échecs et le refroidissement des connexions, sur les
// messages réellement vus dans la base locale entre le 10 et le 24/11/2026.

import "../test-env.ts";

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  classifyFailure, connectionKeyOf, cooldownMessage, cooldownOf, isProviderFailure, noteFailure, noteSuccess, resetCooldowns,
} from "./failures.ts";

describe("classement des échecs", () => {
  const cases: Array<[string, string]> = [
    ["Rate limit exceeded: free-models-per-day. Add 5 credits to unlock 1000 free model requests per day", "provider_quota"],
    ['tool chat failed: 429 {\n  "error": {\n    "message": "Your requests to gpt-5.6-terra for gpt-5.6-terra', "provider_quota"],
    ["Les crédits OpenRouter sont épuisés. Rechargez le compte chez le fournisseur", "provider_credits"],
    ["402 Payment Required: insufficient_credits", "provider_credits"],
    ["Le modèle a refusé l'appel (401) : Azure refuse la clé ou l'endpoint.", "provider_auth"],
    ["Le modèle a refusé l'appel (403) : la clé ou les droits de l'endpoint sont refusés.", "provider_auth"],
    ["Appel LLM vers openrouter.ai refusé : ce déploiement n'autorise que x-resource.openai.azure.com (LLM_UPSTREAM=azure).", "provider_policy"],
    ["DeploymentNotFound: The API deployment for this resource does not exist.", "provider_model"],
    ["upstream error 503 Service Unavailable", "provider_unavailable"],
    ["TypeError: fetch failed", "provider_unavailable"],
    ["Plafond de l'offre atteint pour cette exécution (120 crédits, maximum 100).", "budget"],
    ["Demande refusée par le guardrail « Données clients ».", "guardrail"],
    ["le Rédacteur n'a pas publié", "agent"],
    ["", "agent"],
  ];
  for (const [raw, kind] of cases) {
    it(`${kind} : ${raw.slice(0, 50) || "(vide)"}`, () => {
      assert.equal(classifyFailure(raw).kind, kind);
    });
  }

  it("le message dit la cause et l'action, puis le détail brut", () => {
    const f = classifyFailure("Rate limit exceeded: free-models-per-day. Add 5 credits");
    assert.match(f.message, /^Le quota journalier de modèles gratuits est épuisé/);
    assert.match(f.message, /Détail : Rate limit exceeded/);
  });

  it("le quota journalier refroidit jusqu'à minuit UTC, six heures au plus", () => {
    const at2300 = Date.UTC(2026, 10, 24, 23, 0, 0);
    assert.equal(classifyFailure("free-models-per-day", at2300).cooldownMs, 60 * 60_000);
    const at0100 = Date.UTC(2026, 10, 24, 1, 0, 0);
    assert.equal(classifyFailure("free-models-per-day", at0100).cooldownMs, 6 * 60 * 60_000);
  });

  it("seuls les échecs du fournisseur sont « du fournisseur »", () => {
    assert.ok(isProviderFailure("provider_quota"));
    assert.ok(!isProviderFailure("agent"));
    assert.ok(!isProviderFailure(null));
  });
});

describe("refroidissement des connexions", () => {
  beforeEach(() => resetCooldowns());

  it("la clé suit le choix de connexion de l'agent", () => {
    assert.equal(connectionKeyOf({ hosted_provider_id: "p1", hosted_endpoint_url: null, hosted_model: null } as never), "connector:p1");
    assert.equal(connectionKeyOf({ hosted_provider_id: null, hosted_endpoint_url: "https://gpu", hosted_model: "m" } as never), "server:https://gpu");
    assert.equal(connectionKeyOf({ hosted_provider_id: null, hosted_endpoint_url: null, hosted_model: null } as never), "platform");
  });

  it("un crédit épuisé bloque la connexion, un succès la libère", () => {
    const now = Date.now();
    noteFailure("platform", classifyFailure("402 insufficient credits"), now);
    const c = cooldownOf("platform", now + 60_000);
    assert.ok(c);
    assert.equal(c.kind, "provider_credits");
    assert.match(cooldownMessage(c, now + 60_000), /^Pas lancé : Le compte du fournisseur de modèles n'a plus de crédit\./);
    noteSuccess("platform");
    assert.equal(cooldownOf("platform", now + 60_000), null);
  });

  it("le refroidissement expire seul", () => {
    const now = Date.now();
    noteFailure("platform", classifyFailure("503 overloaded"), now);
    assert.ok(cooldownOf("platform", now + 60_000));
    assert.equal(cooldownOf("platform", now + 3 * 60_000), null);
  });

  it("un échec de l'agent ne refroidit rien", () => {
    noteFailure("platform", classifyFailure("le Rédacteur n'a pas publié"));
    assert.equal(cooldownOf("platform"), null);
  });
});

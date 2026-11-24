// La consommation nomme le fournisseur qui a réellement servi l'appel.

import "../test-env.ts";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { servedBy } from "../edge/_shared/llm-tracking.ts";

describe("fournisseur d'un appel dans la consommation", () => {
  const saved = { up: process.env.LLM_UPSTREAM, or: process.env.OPENROUTER_API_KEY };
  afterEach(() => {
    if (saved.up === undefined) delete process.env.LLM_UPSTREAM; else process.env.LLM_UPSTREAM = saved.up;
    if (saved.or === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = saved.or;
  });

  it("un appel « deepseek » servi par Azure est noté azure", () => {
    process.env.LLM_UPSTREAM = "azure";
    assert.equal(servedBy("deepseek"), "azure");
    assert.equal(servedBy("founderos"), "azure");
  });

  it("OpenRouter, déduit de sa clé quand rien n'est épinglé", () => {
    delete process.env.LLM_UPSTREAM;
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    assert.equal(servedBy("groq"), "openrouter");
  });

  it("sans fournisseur épinglé, le nom reste ; un fournisseur réel n'est jamais renommé", () => {
    process.env.LLM_UPSTREAM = "none";
    delete process.env.OPENROUTER_API_KEY;
    assert.equal(servedBy("deepseek"), "deepseek");
    process.env.LLM_UPSTREAM = "azure";
    assert.equal(servedBy("typesafe"), "typesafe");
    assert.equal(servedBy("connector:gpu.interne"), "connector:gpu.interne");
  });
});

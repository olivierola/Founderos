// La genèse d'un projet : la machine qu'il faut, la sortie du planificateur
// bornée, et le plan sans modèle.

import "../test-env.ts";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fallbackPlan, fullBrief, machineFor, normalizePlan } from "../edge/_shared/project-genesis.ts";
import { blueprintFromTemplate } from "../edge/_shared/teamz.ts";
import { TEAMZ_CATALOG } from "../edge/_shared/teamz-catalog.ts";

const support = blueprintFromTemplate(TEAMZ_CATALOG.find((t) => t.key === "support-desk") ?? TEAMZ_CATALOG[0]);
const noTools = { members: [{ tools: [{ kind: "web_search" }] }] } as never;

describe("genèse : la machine", () => {
  it("pas de machine pour un travail d'applications et de web", () => {
    const m = machineFor("Réponds aux tickets Intercom en moins d'une heure", noTools);
    assert.equal(m.needed, false);
  });
  it("un poste de développement quand l'équipe code", () => {
    const m = machineFor("Maintiens notre application web et corrige les bugs remontés sur GitHub", noTools);
    assert.deepEqual([m.needed, m.preset], [true, "preset-dev-web"]);
  });
  it("un poste d'analyse pour des données", () => {
    assert.equal(machineFor("Analyse nos ventes en SQL et prépare un reporting hebdomadaire", noTools).preset, "preset-data");
  });
  it("un support qui teste un parcours n'a pas de machine (cas vu le 24/11/2026)", () => {
    const supportTeam = { members: [{ tools: [{ kind: "support" }, { kind: "testing" }] }] } as never;
    assert.equal(machineFor("Une équipe qui répond aux tickets du support en moins d'une heure", supportTeam).needed, false);
  });
  it("les outils de l'équipe suffisent, même sans mot-clé", () => {
    const coder = { members: [{ tools: [{ kind: "vibe_code" }] }] } as never;
    assert.equal(machineFor("Occupe-toi du produit", coder).preset, "preset-dev-web");
  });
});

describe("genèse : le plan", () => {
  it("sans modèle, un plan complet et aucune question", () => {
    const p = fallbackPlan("Un support client réactif", support);
    assert.ok(p.project.name.length > 0);
    assert.ok(p.service.name.length > 0);
    assert.equal(p.questions.length, 0);
    assert.ok(p.assumptions.some((a) => /validation/.test(a)), "les actions sortantes attendent une validation");
  });

  it("la sortie du modèle est bornée : deux questions au plus, une réponse par défaut parmi les options", () => {
    const p = normalizePlan({
      project_name: "Support Intercom", service_name: "Support client", summary: "Répondre vite.",
      assumptions: ["Intercom est l'outil de tickets"],
      questions: [
        { question: "Quel outil de tickets ?", options: ["Intercom", "Zendesk"], default: "Zendesk", why: "les outils" },
        { question: "Ton ?", options: ["Formel", "Chaleureux"], default: "inconnu" },
        { question: "Une troisième ?", options: ["A", "B"] },
        { question: "Sans options", options: [] },
      ],
    }, "brief", support);
    assert.equal(p.project.name, "Support Intercom");
    assert.equal(p.questions.length, 2);
    assert.equal(p.questions[0].default, "Zendesk");
    assert.equal(p.questions[1].default, "Formel", "une réponse par défaut hors des options devient la première");
    assert.ok(p.assumptions.includes("Intercom est l'outil de tickets"));
  });

  it("une sortie illisible donne le plan de repli", () => {
    const p = normalizePlan("pas du JSON", "Un support client", support);
    assert.deepEqual(p, fallbackPlan("Un support client", support));
  });

  it("les précisions rejoignent la demande", () => {
    assert.equal(fullBrief("Un support", []), "Un support");
    assert.match(fullBrief("Un support", [{ question: "Quel outil ?", answer: "Zendesk" }, { question: "", answer: "Ton chaleureux" }]),
      /Précisions :\n- Quel outil \? → Zendesk\n- Ton chaleureux$/);
  });
});

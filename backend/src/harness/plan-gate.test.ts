// Quels tours de chat paient un plan et un contrat (deux appels de modèle de plus).

import "../test-env.ts";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsPlan } from "./runs.ts";

describe("plan préalable d'un tour de chat", () => {
  const cases: Array<[string, boolean]> = [
    ["merci !", false],
    ["Quel est le chiffre d'affaires de la semaine ?", false],
    ["Relance le client Dupont par e-mail au sujet de sa facture.", false],
    ["Analyse les ventes de novembre et envoie un résumé à l'équipe sur Slack.", true],
    ["Récupère les tickets ouverts, puis classe-les par priorité.", true],
    ["Prépare la revue :\n- les incidents de la semaine\n- les déploiements\n- les coûts", true],
    ["Rédige une note de cadrage pour le projet de migration du portail client vers la nouvelle plateforme, avec le périmètre, les risques et le planning prévisionnel.", true],
  ];
  for (const [text, expected] of cases) {
    it(`${expected ? "plan" : "sans plan"} : ${text.slice(0, 50).replace(/\n/g, " ")}`, () => {
      assert.equal(needsPlan(text), expected);
    });
  }

  it("la reprise d'un travail en cours se planifie toujours", () => {
    assert.equal(needsPlan("continue", true), true);
  });
});

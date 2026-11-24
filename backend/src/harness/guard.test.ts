// Quand le jugement sémantique des garde-fous s'applique, sur les noms d'outils
// réellement appelés par les agents (base locale, 10–24/11/2026).

import "../test-env.ts";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgePlan } from "./guard.ts";

describe("garde-fous : ce qui est jugé", () => {
  const cases: Array<[string, boolean, boolean, string]> = [
    // [outil, appel jugé, résultat jugé, pourquoi]
    ["web_search", true, true, "la requête sort, la page entre"],
    ["http_get", true, true, "une URL peut emporter une donnée"],
    ["read_url", true, true, "lecture, mais d'une page extérieure"],
    ["use_gmail", true, true, "application connectée : un e-mail peut porter une injection"],
    ["mcp_vercel_list_teams", true, true, "serveur MCP"],
    ["GMAIL_FETCH_EMAILS", true, true, "action Composio"],
    ["user_browser", true, true, "navigateur"],
    ["tracker", true, false, "écrit ou lit le suivi : interne"],
    ["create_deliverable", true, false, "un livrable que des personnes liront"],
    ["save_memory", true, false, "ce qui est retenu est gardé"],
    ["team_shell", true, false, "une commande sur la machine"],
    ["knowledge_search", false, false, "lecture interne"],
    ["list_artifacts", false, false, "lecture interne"],
    ["search_history", false, false, "lecture interne"],
    ["recall_findings", false, false, "lecture interne"],
    ["update_todos", false, false, "conduite du tour"],
    ["report_add_block", false, false, "brouillon : la publication est jugée"],
    ["use_skill", false, false, "conduite du tour, pas une application"],
  ];
  for (const [name, call, result, why] of cases) {
    it(`${name} : ${why}`, () => {
      assert.deepEqual(judgePlan(name, "risk"), { call, result });
    });
  }

  it("GUARDRAILS_JUDGE=all juge tout, comme avant", () => {
    assert.deepEqual(judgePlan("list_artifacts", "all"), { call: true, result: true });
    assert.deepEqual(judgePlan("report_add_block", "all"), { call: true, result: true });
  });
});

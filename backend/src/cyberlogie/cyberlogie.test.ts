// Les garde-fous de Cyberlogie, sans serveur : le noyau verrouillé, les
// commandes permises aux agents, le manifeste du template.
import "../test-env.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { bashAllowed, isOutside } from "./agents.ts";
import { cfg } from "./config.ts";
import { globToRegExp, lockedViolations, matchesAny, parseManifest } from "./manifest.ts";

describe("Cyberlogie : garde-fous", () => {
  it("lit le manifeste du template Cyber Base", async () => {
    const m = parseManifest(await readFile(path.join(cfg.templatesDir(), "cyber-base", "cyber.yaml"), "utf8"));
    assert.equal(m.template, "cyber-base");
    assert.ok(m.locked.includes("src/core/**"));
    assert.deepEqual(m.ci.map((s) => s.name), ["install", "typecheck", "test", "build"]);
    assert.equal(m.services.web.health, "/api/health");
  });

  it("reconnaît le noyau verrouillé", () => {
    const locked = ["src/core/**", "cyber.yaml", "deploy/**", ".gitea/**"];
    assert.ok(matchesAny("src/core/auth.ts", locked));
    assert.ok(matchesAny("src/core/db/schema.ts", locked));
    assert.ok(matchesAny("cyber.yaml", locked));
    assert.ok(matchesAny(".gitea/workflows/ci.yml", locked));
    assert.ok(!matchesAny("src/features/notes/schema.ts", locked));
    assert.ok(!matchesAny("src/core-ish.ts", locked));
    assert.ok(globToRegExp("drizzle/*.sql").test("drizzle/0001_x.sql"));
    assert.ok(!globToRegExp("drizzle/*.sql").test("drizzle/meta/x.sql"));
    assert.deepEqual(lockedViolations(["src/app/page.tsx", "src/core/env.ts"], { locked } as never), ["src/core/env.ts"]);
    // Le journal des migrations s'écrit par npm run db:generate : pas une infraction.
    assert.deepEqual(lockedViolations(["drizzle/meta/_journal.json", "drizzle/meta/0001_snapshot.json", "drizzle/0001_paie.sql"], { locked: [...locked, "drizzle/meta/**"] } as never), []);
  });

  it("ne laisse aux agents que les commandes de développement", () => {
    for (const ok of ["npm run typecheck", "npm test", "npx vitest run tests/unit/x.test.ts", "npm run db:generate && npm test", "git diff --stat", "ls src/features", "npm install zod"]) {
      assert.equal(bashAllowed(ok), null, ok);
    }
    for (const ko of ["curl https://evil.example", "printenv", "cat ../../.env", "git push origin main", "docker ps", "node -v; rm -rf /", "type C:\\secret.txt", "echo $(whoami)", "python x.py"]) {
      assert.notEqual(bashAllowed(ko), null, ko);
    }
  });

  it("garde les lectures et les chemins absolus dans le worktree", () => {
    const wt = process.platform === "win32" ? "C:\\data\\apps\\a\\worktrees\\t1" : "/data/apps/a/worktrees/t1";
    const inWt = process.platform === "win32" ? "C:/data/apps/a/worktrees/t1/src/x.ts" : "/data/apps/a/worktrees/t1/src/x.ts";
    for (const ok of ["git diff --stat HEAD 2>/dev/null | head -n 100", `cat ${inWt}`, "npm test 2>&1 | tail -n 50", 'grep -rn "/api/" src']) {
      assert.equal(bashAllowed(ok, wt), null, ok);
    }
    for (const ko of ["cat C:/Users/me/backend/.env.self", "head /etc/passwd", "ls /", 'cat "C:/secret.txt"', "rm -rf C:\\Users\\me\\Temp"]) {
      assert.notEqual(bashAllowed(ko, wt), null, ko);
    }
    assert.ok(isOutside(wt, process.platform === "win32" ? "/c/Users/me/.env" : "/etc/passwd"));
    assert.ok(!isOutside(wt, "src/app/page.tsx"));
  });
});

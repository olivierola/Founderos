#!/usr/bin/env node
// Démarre FounderOS en local, en mode auto-hébergé (PLATFORM=self) : un seul
// backend Node (base PGlite, authentification, stockage, temps réel, fonctions,
// moteur des agents) et le front Vite branché dessus. Ni Supabase ni Docker.
//
//   npm run dev:local                       tout préparer puis démarrer
//   npm run dev:local -- --import "<URL>"   copier d'abord une base Supabase
//   npm run dev:local -- --no-harness       sans le moteur d'agents (API seule)
//   npm run dev:local -- --backend-only     sans le front
//   npm run dev:local -- --setup-only       préparer sans démarrer
//   npm run dev:local -- --skip-install     ne pas vérifier les dépendances
//
// Étapes : Node ≥ 22 ; dépendances ; backend/.env.self (créé depuis l'exemple,
// JWT_SECRET généré) ; migrations ; import éventuel ; .env.local du front
// (URL et clé anon de la plateforme, sans toucher au .env) ; démarrage des deux
// processus, le front une fois le backend prêt. Ctrl+C arrête tout.

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND = path.join(ROOT, "backend");
const ENV_SELF = path.join(BACKEND, ".env.self");
const ENV_SELF_EXAMPLE = path.join(BACKEND, ".env.self.example");
const FRONT_ENV_LOCAL = path.join(ROOT, ".env.local");
const WIN = process.platform === "win32";
const NPM = WIN ? "npm.cmd" : "npm";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

const step = (msg) => console.log(`\n▸ ${msg}`);
const fail = (msg) => { console.error(`\n✗ ${msg}`); process.exit(1); };

/** Lance une commande et attend sa fin ; s'arrête si elle échoue. */
// Sous Windows, npm.cmd passe par le shell : un argument avec des caractères
// spéciaux (l'URL Postgres d'un import, son mot de passe) est mis entre guillemets.
const quote = (a) => (WIN && /[\s&|<>^"%!()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function run(cmd, cmdArgs, cwd, { capture = false } = {}) {
  const r = spawnSync(cmd, cmdArgs.map(quote), { cwd, stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit", encoding: "utf8", shell: WIN });
  if (r.status !== 0) fail(`${cmd} ${cmdArgs.join(" ")} a échoué (code ${r.status}).`);
  return r.stdout ?? "";
}

// ── Fichiers .env ────────────────────────────────────────────────────────────

const parseEnv = (text) => Object.fromEntries(
  text.split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);

/** Pose des variables dans un fichier .env : remplace la ligne existante, ajoute sinon ; garde le reste. */
function setEnv(file, values, header) {
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const active = new RegExp(`^[ \\t]*${k}[ \\t]*=.*$`, "m");
    const commented = new RegExp(`^[ \\t]*#[ \\t]*${k}[ \\t]*=.*$`, "m");
    if (active.test(text)) text = text.replace(active, line);
    else if (commented.test(text)) text = text.replace(commented, line);
    else {
      if (text && !text.endsWith(eol)) text += eol;
      if (header && !text.includes(header)) text += `${header}${eol}`;
      text += `${line}${eol}`;
    }
  }
  writeFileSync(file, text);
}

/** Retire des variables d'un fichier .env (les lignes actives seulement). */
function unsetEnv(file, keys) {
  const text = readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const out = text.split(/\r?\n/).filter((l) => !keys.some((k) => new RegExp(`^[ 	]*${k}[ 	]*=`).test(l)));
  writeFileSync(file, out.join(eol));
}

// ── 1. Node ──────────────────────────────────────────────────────────────────

step("Vérification de Node");
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) fail(`Node 22 ou plus est requis (installé : ${process.versions.node}).`);
console.log(`  Node ${process.versions.node}`);

// ── 2. Dépendances ───────────────────────────────────────────────────────────

if (!has("--skip-install")) {
  step("Dépendances");
  for (const dir of [ROOT, BACKEND]) {
    const label = path.relative(ROOT, dir) || "front";
    if (existsSync(path.join(dir, "node_modules"))) { console.log(`  ${label} : déjà installées`); continue; }
    console.log(`  ${label} : npm install…`);
    run(NPM, ["install"], dir);
  }
}

// ── 3. backend/.env.self ─────────────────────────────────────────────────────

step("Configuration du backend (backend/.env.self)");
if (!existsSync(ENV_SELF)) {
  if (!existsSync(ENV_SELF_EXAMPLE)) fail("backend/.env.self.example est introuvable.");
  copyFileSync(ENV_SELF_EXAMPLE, ENV_SELF);
  console.log("  créé depuis .env.self.example");
}
let env = parseEnv(readFileSync(ENV_SELF, "utf8"));
const fixes = {};
if (env.PLATFORM !== "self") fixes.PLATFORM = "self";
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
  // Garder ce secret : les sessions et les clés anon / service_role en dérivent.
  fixes.JWT_SECRET = randomBytes(32).toString("hex");
  console.log("  JWT_SECRET généré");
}
if (!env.CREDENTIAL_ENCRYPTION_KEY) {
  // Chiffre les secrets stockés (identités des agents sur les machines,
  // connecteurs, en-têtes MCP). Le garder : sans lui, ils sont illisibles.
  fixes.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  console.log("  CREDENTIAL_ENCRYPTION_KEY générée");
}
if (!env.DATABASE_URL) fixes.DATABASE_URL = "pglite://./.data/pg";
if (!env.FUNCTIONS_URL) fixes.FUNCTIONS_URL = `http://localhost:${env.PORT || 8787}`;
const wantHarness = has("--no-harness") ? "0" : has("--harness") || env.HARNESS_AGENTS === undefined ? "1" : env.HARNESS_AGENTS;
if (env.HARNESS_AGENTS !== wantHarness) fixes.HARNESS_AGENTS = wantHarness;
if (Object.keys(fixes).length) setEnv(ENV_SELF, fixes);
env = parseEnv(readFileSync(ENV_SELF, "utf8"));
const backendUrl = (env.FUNCTIONS_URL || `http://localhost:${env.PORT || 8787}`).replace(/\/$/, "");
console.log(`  base : ${env.DATABASE_URL}`);
console.log(`  moteur d'agents (Claude Agent SDK) : ${env.HARNESS_AGENTS === "0" ? "éteint (--no-harness)" : "démarré"}`);
// ── Les machines des équipes d'agents ──
// Elles se créent à la demande depuis l'onglet Machines (un conteneur par
// machine, avec son adresse et son jeton) : plus de machine partagée posée par
// TEAM_MACHINE_URL / TEAM_MACHINE_TOKEN. On retire ces deux variables si un
// ancien .env.self les porte encore, et on dit si Docker répond.
const stale = ["TEAM_MACHINE_URL", "TEAM_MACHINE_TOKEN"].filter((k) => k in env);
if (stale.length) {
  unsetEnv(ENV_SELF, stale);
  env = parseEnv(readFileSync(ENV_SELF, "utf8"));
  console.log(`  retiré de .env.self : ${stale.join(", ")} (les machines se créent dans l'onglet Machines)`);
}
// Les réglages de l'ancien moteur (OpenCode) ne servent plus.
const oldHarness = ["HARNESS_OPENCODE", "HARNESS_MODEL", "HARNESS_FETCH_MODELS"].filter((k) => k in env);
if (oldHarness.length) {
  unsetEnv(ENV_SELF, oldHarness);
  env = parseEnv(readFileSync(ENV_SELF, "utf8"));
  console.log(`  retiré de .env.self : ${oldHarness.join(", ")} (moteur OpenCode remplacé par le Claude Agent SDK)`);
}
const docker = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8", shell: WIN });
if (docker.status === 0 && docker.stdout.trim()) {
  console.log(`  machines à la demande : Docker ${docker.stdout.trim()} répond`);
} else {
  console.log("  ⚠ Docker ne répond pas : l'onglet Machines ne pourra pas créer de machine (lancez Docker Desktop).");
}

const LLM_KEYS = ["OPENROUTER_API_KEY", "LLM_API_KEY", "AZURE_OPENAI_API_KEY", "RUNWARE_API_KEY", "DEEPSEEK_API_KEY", "GROQ_API_KEY"];
if (!LLM_KEYS.some((k) => env[k])) {
  console.log(`  ⚠ aucune clé de modèle dans .env.self (${LLM_KEYS.slice(0, 2).join(", ")}…) : les agents ne pourront pas répondre.`);
  console.log("    Ajoutez par exemple LLM_UPSTREAM=openrouter et OPENROUTER_API_KEY=… dans backend/.env.self.");
}

// ── 4. Migrations ────────────────────────────────────────────────────────────

step("Migrations de la base locale");
run(NPM, ["run", "--silent", "platform", "--", "migrate"], BACKEND);

// ── 5. Import éventuel ───────────────────────────────────────────────────────

const importUrl = opt("--import");
if (importUrl) {
  step("Import de la base Supabase");
  const importArgs = ["run", "--silent", "platform", "--", "import", "--from", importUrl];
  if (has("--force")) importArgs.push("--force");
  if (opt("--source-url") && opt("--source-key")) importArgs.push("--storage", "--source-url", opt("--source-url"), "--source-key", opt("--source-key"));
  run(NPM, importArgs, BACKEND);
}

// ── 6. Le front branché sur la plateforme (.env.local) ──────────────────────

step("Configuration du front (.env.local)");
const keysOut = run(NPM, ["run", "--silent", "platform", "--", "keys"], BACKEND, { capture: true });
const keys = parseEnv(keysOut);
if (!keys.VITE_SUPABASE_ANON_KEY) fail("`npm run platform -- keys` n'a pas rendu de clé anon.");
// .env.local l'emporte sur .env pour Vite : le .env du mode cloud reste intact.
setEnv(FRONT_ENV_LOCAL, {
  VITE_SUPABASE_URL: keys.VITE_SUPABASE_URL || backendUrl,
  VITE_SUPABASE_ANON_KEY: keys.VITE_SUPABASE_ANON_KEY,
  VITE_API_URL: keys.VITE_API_URL || backendUrl,
}, "# Plateforme auto-hébergée (scripts/start-local.mjs)");
console.log(`  front → ${backendUrl}`);
console.log("  (pour revenir au cloud : supprimez ces trois lignes de .env.local)");

if (has("--setup-only")) {
  console.log("\n✓ Prêt. Démarrez avec : npm run dev:local -- --skip-install");
  process.exit(0);
}

// ── 7. Démarrage ─────────────────────────────────────────────────────────────

const children = [];
function start(label, cmd, cmdArgs, cwd) {
  const child = spawn(cmd, cmdArgs, { cwd, shell: WIN, env: process.env });
  const prefix = (line) => `${label} │ ${line}`;
  for (const stream of [child.stdout, child.stderr]) {
    let buf = "";
    stream.on("data", (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const l of lines) console.log(prefix(l));
    });
  }
  child.on("exit", (code) => {
    console.log(prefix(`arrêté (code ${code ?? "signal"})`));
    shutdown(code ?? 0);
  });
  children.push(child);
  return child;
}

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    if (c.exitCode !== null) continue;
    // Sous Windows, le shell garde ses enfants : on arrête l'arbre entier.
    if (WIN) spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    else c.kill("SIGINT");
  }
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function waitForBackend(timeoutMs = 180_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !stopping) {
    try {
      const res = await fetch(`${backendUrl}/health`);
      if (res.ok) return true;
    } catch { /* pas encore prêt */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

step("Démarrage");
start("backend", NPM, ["run", "dev:self"], BACKEND);
if (!has("--backend-only")) {
  console.log("  le front démarrera dès que le backend répondra (premier démarrage du harnais : ~20 s)…");
  if (await waitForBackend()) {
    start("front  ", NPM, ["run", "dev"], ROOT);
    console.log(`\n✓ Backend : ${backendUrl}   Front : http://localhost:5173 (ou le port affiché par Vite)   Ctrl+C pour arrêter.\n`);
  } else if (!stopping) {
    console.log("  ⚠ le backend ne répond pas sur /health : le front n'est pas lancé. Voir les messages « backend » ci-dessus.");
  }
}

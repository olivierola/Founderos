# Harnais des agents : bascule d'OpenCode vers le Claude Agent SDK

Le moteur des agents FounderOS est désormais le **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`), c'est-à-dire Claude Code utilisé comme bibliothèque. OpenCode (`@opencode/sdk`, `@opencode/plugin`, `effect`) est retiré, sans interrupteur de repli.

Ce qui ne change pas :
- le contrat avec le front : `run_id`, timeline, `live_output`, todos, questions ;
- les tables, sans aucune migration SQL ;
- `runs.ts` (`startAgentRun`), `lifecycle.ts`, `controller.ts`, `guard.ts`, l'outillage par lots (`toolkit/catalogue.ts`, `context.ts`, `grep.ts`, `specialists.ts`) et `loadKit`.

Les colonnes `opencode_session_id` gardent leur nom ; elles contiennent maintenant l'identifiant de session du SDK (un UUID). Un ancien identifiant OpenCode est traité comme « pas de session » : la conversation est réamorcée depuis son historique.

## Architecture

```
startAgentRun (runs.ts)
  └─ chat.ts : startChatTurn / startTaskRun
       └─ agent-session.ts : une session par run (openAgentSession, sessionEngine)
            └─ engine.ts : AgentSession = query() du SDK en entrée en flux
                 · un sous-processus Claude Code par session ouverte
                 · cwd = dossier de l'agent (HARNESS_DIR/agents/<id>)
                 · serveur MCP « founderos » du run (toolkit/mcp.ts)
                 · spécialistes = AgentDefinition (outil Agent)
                 · session écrite sur disque (HARNESS_DIR/claude), reprise par `resume`
            └─ messages du SDK → bridge.ts → tables lues par le front
  sous-processus Claude Code ──HTTP──▶ llm-gateway.ts (127.0.0.1, jeton, une clé par session)
       · connexion Anthropic native : relayée telle quelle
       · sinon anthropic-openai.ts : Messages ↔ chat/completions, flux SSE retraduit
       · puis les dialectes existants (adaptChatBody : OpenRouter, Azure, Runware)
```

Le sous-processus ne reçoit qu'un environnement minimal (`engineEnv`) : l'adresse de la passerelle, son jeton, `CLAUDE_CONFIG_DIR`, les alias de modèle, et la coupure de tout trafic sortant de Claude Code (télémétrie, mises à jour, rapports d'erreur). Aucun secret du backend n'y passe.

## La passerelle (llm-gateway.ts)

Elle reprend ce que faisaient les hooks d'OpenCode, à chaque requête :

| Rôle | Comment |
|---|---|
| Modèle du tour | l'alias `founderos-main` devient le modèle choisi (palier, escalade, composer) ; `founderos-light` (et les appels « haiku ») devient le palier léger |
| Replis OpenRouter | une route « a,b,c » devient `model: a` + `models: [a,b,c]`, aussi derrière un proxy |
| Lots d'outils | seule une requête qui porte `open_lot` (l'agent principal) est filtrée ; les spécialistes sont limités par leur `AgentDefinition.tools` |
| Vrais schémas | le serveur MCP déclare des schémas souples, la passerelle pose les vrais |
| Noms courts | le modèle voit `grep`, `web`… (les noms cités par les prompts) ; la réponse revient en `mcp__founderos__…`, y compris pour un outil d'un lot fermé, que FounderOS refuse alors avec « n'est pas ouvert » |
| Contexte épinglé | `<working_context>` ajouté en dernier, marqué volatil |
| Purge | les vieux résultats d'outils remplacés par un renvoi `read_tool_output` (context-manager.ts) |
| Cache | `prompt_cache_key` de l'agent, mesure du préfixe repris (cache.ts) |
| Coût | chaque requête est comptée au prix du modèle (llm-pricing), ou au coût rendu par OpenRouter ; `total_cost_usd` du SDK n'est pas utilisé |
| Erreurs | au format Anthropic : Claude Code relance seul les 429 et 5xx ; les autres finissent le run |

## Le pont (bridge.ts)

| Message du SDK | Effet |
|---|---|
| `stream_event` (texte) | `live_output`, au plus toutes les 700 ms |
| `assistant` : `tool_use` | événement `tool_call` (préfixe MCP retiré, `subagent` si l'appel vient d'un spécialiste) ; `todowrite` met à jour les todos |
| `user` : `tool_result` | événement `tool_result` ; la question à la personne met le run en `awaiting_input` et interrompt le tour |
| `system` `compact_boundary` / `api_retry` | statut dans la timeline |
| `result` | fin du run (réussi, échoué, annulé), après un court délai de grâce s'il reste des messages en file (pilotage pendant le tour) |

Consommation, étapes et plafond de dépense viennent de la passerelle (`usage`).

Au redémarrage du backend, les runs encore `running` reprennent leur session avec une consigne (`RESTART_TEXT`) : vérifier l'état avant de relancer une action interrompue.

## Les outils

- Le noyau, en outils MCP FounderOS : `grep`, `open_lot`, `build_context`, `context_page`, `remember`, `read_tool_output`, `todowrite`, `question`, `skill`.
- `question` est absent des runs sans personne pour répondre.
- Les lots : `web`, `livrables`, `applications`, `metier`, `fichiers` (Read, Write, Edit, Glob natifs, limités au dossier de l'agent par un hook PreToolUse).
- `Agent` pour les spécialistes de l'agent, sous-agents prédéfinis de Claude Code exclus.
- Bash, WebFetch, WebSearch et NotebookEdit sont exclus. Bash n'est permis que dans le conteneur d'un agent embarqué.

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `HARNESS_AGENTS` | `1` | `0` coupe le moteur : les runs répondent 503 |
| `HARNESS_DIR` | `./.data/harness` | sessions, dossiers des agents, sorties conservées ; un volume qui dure, un seul réplica |
| `HARNESS_MAX_SESSIONS` | `8` | sous-processus Claude Code simultanés ; au-delà, le run attend |
| `HARNESS_COMPACT_PCT` | `70` | seuil de compaction de Claude Code, en % d'une fenêtre de 128 k |
| `HARNESS_TOOLKIT` | `1` | `0` : le noyau seul, sans les lots |
| `HARNESS_STICKY_LOTS` | `1` | `0` : ouvrir un lot ferme le précédent |
| `HARNESS_CLAUDE_PATH` | binaire du paquet | un autre binaire Claude Code |

`HARNESS_OPENCODE`, `HARNESS_MODEL` et `HARNESS_FETCH_MODELS` n'existent plus (`scripts/start-local.mjs` les retire de `.env.self`).

## Limites connues

- **Mémoire.** Chaque session ouverte est un sous-processus de 150 à 250 Mo. `HARNESS_MAX_SESSIONS` borne leur nombre.
- **Modèles.** Claude Code est réglé pour les modèles Claude. Un autre modèle, avec le prompt et les outils FounderOS, se comporte à peu près comme sous OpenCode, sans garantie de plus.
- **Compaction et titres.** La compaction est celle de Claude Code, et le titrage des sessions par le moteur disparaît.
- **Image Docker.** Le binaire Claude Code doit être présent dans l'image du backend et dans celle de l'agent embarqué. Le Dockerfile est à jour, mais l'image n'a pas été construite.

## Tests

`npm test` dans `backend/`. Les tests du moteur lancent le vrai sous-processus Claude Code contre un faux fournisseur compatible OpenAI (`testing.ts`) :

- `chat.test`, `host.test`, `lifecycle.test`, `toolkit.test`, `agents.test`, `cache.e2e.test` et `harness.e2e.test` (sur la plateforme locale, PGlite) ;
- `anthropic-openai.test` et `llm-gateway.test`, sans Claude Code.

Un essai réel demande une clé (par exemple `OPENROUTER_API_KEY` dans `.env.self`), puis `npm run dev:self` et un chat avec un agent.

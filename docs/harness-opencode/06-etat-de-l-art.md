# 06 — Écarts avec l'état de l'art, et ce qui a été fait

2 décembre 2026. Source : le rapport « Agent Forge — Harness des agents : état de l'art et plan » (24 fonctionnalités, phases 0 à 7), appliqué à notre harnais OpenCode 2.3.2 embarqué (`backend/src/harness`).

Le principal écart était le même que dans le rapport : le cache de préfixe ne servait presque pas. Quatre choses changeaient le début de chaque requête :

1. le contexte du run (`<run_context>` : mémoire, skills, heure) était dans le prompt système et changeait à chaque tour de conversation ;
2. le bilan de l'agent (« Ton bilan sur 14 jours : N exécutions… ») était dans le prompt système et changeait après chaque run ;
3. le contexte épinglé (`<working_context>`) était dans le prompt système et changeait à chaque `context_page keep/drop` ;
4. ouvrir un lot retirait les outils de l'autre, alors que les outils ouvrent la requête.

Le coût n'était pas compté hors OpenRouter : OpenCode compte 0 $ quand le fournisseur ne renvoie pas de coût et qu'aucun prix n'est déclaré. Le plafond de dépense d'un run ne voyait donc rien sur Azure ni sur les connecteurs.

## Mesure

Faux modèle qui capture les requêtes, OpenCode réel, 5 appels avec outil (`src/harness/cache.e2e.test.ts`) :

| Critère | Résultat |
| --- | --- |
| Préfixe de l'appel précédent repris à l'identique, appels 2 à 5 | 100 % à chaque appel, aucune casse |
| Prompt système et outils d'un tour de conversation au suivant | identiques (seul le tour précédent est relu) |
| Clé de cache | celle de l'agent (`fos-…`), la même pour tous ses runs tant que son prompt ne change pas |
| Coût d'un run sans coût renvoyé par le fournisseur | compté au prix du modèle, lecture du cache à 10 % |

Rien n'a encore tourné sur un vrai fournisseur. À vérifier en premier : `prompt_cache_key` accepté par Azure, marqueurs Claude via OpenRouter (`cacheFormat: "anthropic"`), `reasoning_effort` sur Azure.

## Les 24 fonctionnalités du rapport, chez nous

| Fonctionnalité | Avant | Maintenant |
| --- | --- | --- |
| Comptage du cache et coût réel | Coût à 0 hors OpenRouter ; tokens en cache facturés plein tarif (llm_usage, crédits) | Prix déclarés par modèle (`cache.ts`), écriture en cache comptée, crédits et llm_usage au dixième pour l'entrée en cache, bilan de cache par run |
| Évaluations et tests de harnais | 4 évals, aucune de sécurité | +1 éval d'injection, +25 tests. Les 20 tâches tirées de vrais échecs restent à écrire |
| Vérification complète | Le juge du contrat ne voyait que le nom et la taille des livrables | Il en voit un extrait (2 500 caractères pour les deux premiers, 1 000 pour les suivants) |
| Garde-fous sur toutes les sorties | La réponse finale n'était pas contrôlée | `guardOutput` avant publication, incident en cas de blocage |
| Préfixe stable, rappel en fin de messages | 4 casses (ci-dessus) | Contexte du run juste avant le message qui a ouvert le run ; bilan dans ce contexte ; contexte épinglé en dernier message ; lots cumulatifs |
| Clé de cache, durée, marqueurs Claude | Clé = session ; pas de marqueurs | Clé par agent et empreinte du prompt ; Claude : marqueurs Anthropic, 1 h ; Azure/OpenAI : clé envoyée |
| Alerte sur casse de cache | Absente | Chaque requête comparée à la précédente (`http.request`) ; casse tracée (événement `log`) |
| Purge par lots des vieux résultats | Absente | Au-delà de min(60 k, 50 % de la fenêtre), hors des 6 derniers, si le gain dépasse 10 k tokens ; copie relisible |
| Compaction structurée | Générique, à ~85 % | À 70 % (`HARNESS_COMPACTION_BUFFER`), résumé à sections fixes |
| Budget de contexte par bloc | Absent | Poids par bloc (système, outils, historique, résultats), tracé à chaque quart de la fenêtre. Le profil petit modèle reste à faire (fenêtre fixée à 128 k) |
| Gros résultats en fichiers interrogeables | Perdus depuis 0314 (table supprimée) | Gardés sur le disque du harnais 14 jours, relus par `read_tool_output` (tranche ou mots-clés) |
| Chargement d'outils à la demande | Lots, mais chaque changement cassait le cache | Lots cumulatifs (`HARNESS_STICKY_LOTS=0` rétablit un lot à la fois) |
| Sorties structurées par schéma | `json_object` et une consigne en phrase | Plan en `json_schema` strict, repli en `json_object` si le fournisseur refuse. Contrat et juge restent en `json_object` |
| Appel d'outils par programme | Absent | Non fait (P2) |
| MCP 2026-07-28 | 2025-06-18 | Non fait (P2) |
| Reprise après redémarrage | Native (OpenCode reprend la session, le pont réattache le run) | Inchangé |
| Idempotence des écritures | Registre supprimé par 0314 | Registre sur disque (fsync) : une action faite n'est pas rejouée ; une action interrompue est déclarée incertaine, jamais rejouée seule |
| File d'attente, quotas, validations persistantes | Chat refusé au-delà du quota de runs simultanés | Inchangé (les missions ont leur file) |
| Suivi des sources non fiables | Garde-fous seulement | Résultats externes balisés ; après une lecture non fiable, toute écriture dehors attend une validation liée à ses arguments exacts (`HARNESS_TAINT_GATE=0` coupe la règle) |
| Bac à sable d'exécution | Machines d'équipe ; shell refusé sur l'hôte | Inchangé |
| Effort de raisonnement, routage, repli | Routes et replis | Effort `high` au palier lourd, `low` au léger et pour la compaction (modèles de raisonnement, hors OpenRouter) |
| Contrat de sous-agent, budget partagé | Coût des spécialistes non compté dans le run | Compté dans le run parent (plafond compris) ; compte rendu de 1 500 mots au plus, avec renvois |
| Mémoire et apprentissage des échecs | agent-learning, persistFindings | Inchangé |
| Flux de jetons, traces OpenTelemetry | Flux (`live_output`) | OpenTelemetry non fait (P2) |

En plus du tableau : `http_get` suit les redirections avec un contrôle anti-SSRF à chaque saut (`safeFetch`) ; les outils MCP sont épinglés (une description ou un schéma qui change déclenche un incident de gouvernance).

## Réglages

| Variable | Défaut | Effet |
| --- | --- | --- |
| `HARNESS_STICKY_LOTS` | activé | `0` : un seul lot ouvert à la fois |
| `HARNESS_TAINT_GATE` | activé | `0` : plus de validation après lecture non fiable (le balisage reste) |
| `HARNESS_COMPACTION_BUFFER` | `30%` | Part de la fenêtre gardée libre avant compaction |
| `LLM_PROMPT_CACHE_TTL` | `1h` | Durée du cache Claude (`5m` : défaut du fournisseur) |

## Fichiers

- `backend/src/harness/cache.ts` : prix et réglages de cache par modèle, clé de l'agent, analyse du préfixe.
- `backend/src/harness/context-manager.ts` : placement, purge par lots, mesure, consigne de compaction.
- `backend/src/harness/outputs.ts`, `ledger.ts`, `provenance.ts`, `pins.ts` : sorties conservées, idempotence, provenance, épinglage.
- Modifiés : `agent-plugin.ts`, `toolkit/plugin.ts`, `runtime.ts`, `bridge.ts`, `lifecycle.ts`, `guard.ts`, `host.ts`, `agent-profile.ts`, `_shared/ai.ts`, `agent-loop.ts`, `llm-pricing.ts`, `llm-tracking.ts`, `metering.ts`, `internal-agent-tools.ts`.

## Reste à faire

1. Essai réel sur Azure (gpt-5) et sur Claude via OpenRouter : taux de cache lu à partir de l'étape 4 (cible : plus de 70 %).
2. Vingt tâches d'évaluation tirées de runs ratés, trois essais chacune.
3. File d'attente pour les chats au-delà du quota de runs simultanés.
4. Profil petit modèle (fenêtre lue depuis le connecteur, règles courtes, 5 à 8 outils).
5. Suivre le taux de validations inutiles créées par la règle de contamination (cible du rapport : moins de 5 %).

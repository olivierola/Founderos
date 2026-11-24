# FounderOS

Une plateforme d'agents IA gouvernés, qui travaillent dans votre infrastructure.

Les agents y ont un rôle, des ressources (lots d'outils, connexions, connaissances), une machine où exécuter, et des règles : approbations, garde-fous, audit. Ils travaillent en équipes, sur des missions, par chat, dans des salles ou des workflows, et répondent depuis Slack ou Teams.

## Architecture

| Partie | Où | Rôle |
|---|---|---|
| Interface | `src/` (Vite, React, TypeScript) | Les espaces de travail (agents, missions, ressources, machines, suivi) et l'administration de l'organisation |
| Backend | `backend/` (Node 24, Express) | Les fonctions (`/functions/v1`, source : `backend/src/edge`) et le moteur d'agents. En `PLATFORM=self`, il sert aussi la base, l'auth, le stockage et le temps réel sur PostgreSQL (PGlite en local) |
| Moteur d'agents | `backend/src/harness` | Le harnais OpenCode embarqué : boucle d'agent, outils, permissions, reprise après arrêt. Contrat de succès, garde-fous et preuves ajoutés par FounderOS (`docs/harness-opencode`) |
| Base | `supabase/migrations` | Le schéma PostgreSQL et ses règles d'accès (RLS) |
| Serveurs MCP | `MCP/` | Un serveur par cluster, mTLS, jeton tournant, politique OPA, approbations signées (`docs/architecture-hub.md`) |
| Machines | `team-machine/` | Le poste Linux où les agents d'une équipe exécutent leur travail |
| Agents embarqués | `embedded/` | Un agent dans son propre conteneur, relié à la plateforme par une clé d'API |

## Démarrer en local

```bash
npm install && npm --prefix backend install
npm run dev:local
```

`dev:local` prépare `backend/.env.self`, démarre le backend en mode auto-hébergé (base PGlite dans `backend/.data`) puis l'interface. Détails : [docs/demarrage-local.md](docs/demarrage-local.md).

Il faut une connexion à un modèle : `OPENROUTER_API_KEY`, ou `LLM_UPSTREAM` avec sa clé (Azure OpenAI, LiteLLM…). Les modèles gratuits d'OpenRouter ont un quota journalier : pour un usage réel, choisissez des modèles payants (Organisation › Outils des agents › Modèles).

## Vérifier

```bash
npm run typecheck                    # interface
npm --prefix backend run typecheck
npm --prefix backend test            # dont les e2e sur PGlite, toutes migrations appliquées
npm --prefix backend run eval        # évals du moteur, modèle simulé
```

La CI (`.github/workflows/ci.yml`) joue les mêmes commandes et construit l'interface.

## Déployer

- Kubernetes ou OpenShift : le chart [deploy/helm/founderos](deploy/helm/founderos), généré par l'installateur ([docs/install](docs/install/README.md)). Le backend tourne en un seul réplica, avec un volume pour les sessions du moteur.
- Docker Compose : [deploy/compose](deploy/compose).

## Ce qui a été retiré

Le dossier [inutiles/](inutiles/README.md) garde, avec leur historique, les modules et projets sortis du produit le 24/11/2026 (DevOps, Fine-tuning Studio, ancien cloud Supabase…), et comment les remettre.

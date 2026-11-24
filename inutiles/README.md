# inutiles/

Ce qui a été retiré du produit le 24/11/2026, au début du recentrage (branche locale `refonte`). Rien n'est supprimé : chaque élément garde son historique git et peut revenir à sa place.

Aucun outil ne lit ce dossier. Il est hors du typecheck du front (`src`) et du backend (`backend/src`), des tests et des images Docker.

## Ce qu'il contient

| Dossier | Contenu | Pourquoi |
|---|---|---|
| `front/` | 100 fichiers de `src/`, à leur chemin d'origine | Plus aucune route ni import ne les atteint : DevOps, Fine-tuning Studio, AI Ops infra (serveurs, temps réel, incidents infra, déploiement, monitoring), Simulations, Test runs et Vibe Code en page, l'ancien module Gouvernance (registre, risques, politiques, contrôles, audit…), les actions admin du cockpit SaaS, le CRM, la liste d'agents en double de l'AI Workforce, l'écosystème, la page Tâches, et 43 fichiers déjà morts avant la refonte |
| `backend-edge/` | 21 fonctions | `ops-*` (15, DevOps), `admin-action-approve`, `execute-admin-action`, `sync-posthog`, `sync-stripe-data` (actions admin du cockpit SaaS), `marketing-generate`, `marketing-publish` |
| `backend-shared/` | `stripe.ts`, `schema-drift.ts` | Plus aucun module ne les importe |
| `supabase-functions/` | l'ancien `supabase/functions` | Version figée de l'ancien cloud Supabase (ancien moteur). La source est `backend/src/edge` depuis le 23/11 |
| `projets/` | `mobile`, `runner`, `runner-vercel`, `ops-runner`, `sdk` | Inactifs depuis des mois, ou remplacés : plus de mode runner ni sandbox depuis 0315 (machines d'équipe), plus de DevOps. `runner/src/voice.js` peut servir aux agents de réunion |
| `racine/` | fichiers épars de la racine | Spécifications et documentation du produit d'origine (cockpit SaaS), un fichier vide, une page de test du widget, le paquet `report-artisan.skill` (sa source reste dans `report-artisan-src/`) |
| `scripts/` | `redeploy-all-functions.ps1` | Déployait `supabase/functions` vers l'ancien cloud |
| `migrations-a-valider/` | `archive_unused_tables.sql` | 51 tables des modules retirés, à passer dans un schéma `inutiles` (pas supprimées). Vérifiée sur une base neuve, **pas appliquée** : à copier dans `supabase/migrations`, avec le numéro suivant, quand le recentrage est validé |

## Ce qui reste volontairement en place

- Les fonctions qu'un agent appelle encore : `vibe-code`, `simulation-prepare`, `test-run-orchestrate`, `armada-generate-tests`, `office-ai`, `aiops-infra` (modèles), `crm-action` (outil CRM, éteint sans `CRM_ENABLED=1`).
- Les tables en base : voir `migrations-a-valider/`. La synchronisation du CRM, elle, est éteinte dès maintenant (migration 0321, `crm_sync_set`), sans rien supprimer.
- Les migrations de skills (0165–0176) : elles font partie de l'historique des migrations.
- `mcp-context-forge/`, clone de référence du POC ContextForge, laissé à sa place.

## Remettre un élément

```bash
git mv inutiles/front/src/features/ops/VibeCode.tsx src/features/ops/VibeCode.tsx
git mv inutiles/backend-edge/ops-run-checks backend/src/edge/ops-run-checks
```

Il faut ensuite rebrancher ce qui le reliait au produit :
- pour une page : sa route dans `src/app/router.tsx` et son entrée dans `src/lib/navigation.ts` ;
- pour une fonction : sa ligne dans `backend/src/edge/registry.ts`.

## 24/11/2026 : la DA par adresse

`front/hooks/useBrandTheme.ts` posait `.sd-brand` depuis les deux coques. La classe est maintenant posée selon l'adresse par `src/lib/appTypography.ts`, sur toutes les pages de l'application. Pour revenir en arrière : remettre le fichier dans `src/hooks/` et ses deux appels (`AppShell`, `ServiceDashboardShell`).

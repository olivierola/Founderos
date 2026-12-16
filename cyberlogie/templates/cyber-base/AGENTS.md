# Règles pour les agents qui construisent cette application

Cette application part du template **Cyber Base**. Le socle est déjà fait et testé :
comptes (Better Auth), organisations et rôles, base Postgres (Drizzle), paiements
Stripe, e-mails, stockage, tâches de fond, clés d'API, webhooks, audit, drapeaux,
français et anglais.

## Ce que tu ne touches pas
`src/core/**`, les routes du socle (`src/app/api/cyber-admin`, `health`, `auth`, `stripe`, `billing`), `drizzle/meta/**`, `cyber.yaml`, `Dockerfile`, `deploy/**`, `.gitea/**`.
Si une demande exige de les modifier, dis-le dans ton résumé au lieu de le faire.

## Où tu construis
- une fonctionnalité = un dossier `src/features/<nom>/` (voir `src/features/README.md`, et `notes/` comme modèle) ;
- ses pages dans `src/app/app/<nom>/`, ses liens dans `src/app/app/layout.tsx` ;
- ses textes dans `src/messages/fr.ts` ET `src/messages/en.ts` ;
- ses tables réexportées dans `src/features/schema.ts`, puis `npm run db:generate` : une nouvelle migration dans `drizzle/`. Une migration déjà écrite ne se modifie jamais ;
- ses actions dans `src/features/permissions.ts`.

## Les règles
1. Toute donnée métier porte `organizationId`, et toute lecture filtre dessus.
2. Toute server action commence par `requireOrg()` ou `requirePermission("<action>")`.
3. Les entrées sont validées avec zod.
4. Une action sensible appelle `audit(...)`.
5. Pas de nouvelle dépendance sans raison écrite dans ton résumé.
6. Chaque fonctionnalité a son test dans `tests/unit/` (base PGlite en mémoire : `freshDb()`).
7. Avant de finir : `npm run typecheck` et `npm test` passent.

## Commandes
- `npm run dev` : l'app sur http://localhost:3000 (base PGlite locale) ;
- `npm run typecheck`, `npm test`, `npm run build` ;
- `npm run db:generate` : la migration SQL des tables ajoutées.

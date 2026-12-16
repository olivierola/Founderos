# src/features : où l'application grandit

Chaque fonctionnalité a son dossier (`src/features/<nom>/`) avec :

- `schema.ts` : ses tables Drizzle, toujours avec `organizationId` (une ligne appartient à une organisation) ;
- `actions.ts` : ses server actions, qui commencent par `requireOrg()` ou `requirePermission()` ;
- `queries.ts` : ses lectures, toujours filtrées par `organizationId` ;
- ses composants.

Puis :

1. réexporter ses tables dans `src/features/schema.ts` ;
2. déclarer ses actions dans `src/features/permissions.ts` ;
3. ses pages dans `src/app/app/<nom>/` ;
4. `npm run db:generate` pour la migration SQL (dans `drizzle/`) ;
5. un test dans `tests/unit/`.

`notes/` est l'exemple à suivre.

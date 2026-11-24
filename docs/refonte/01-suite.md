# Refonte : la suite

État au 24/11/2026, branche locale `refonte`. Ce qui est fait est décrit dans les messages de commit et dans `inutiles/README.md`. Ce document couvre ce qui reste. On y trouve d'abord les décisions qui t'appartiennent, puis les trois chantiers de structure, à valider avant de les implémenter.

## 1. Les décisions à prendre

| Décision | Pourquoi elle bloque | Ce que je ferai une fois tranchée |
|---|---|---|
| **Un modèle payant par défaut** (fournisseur, budget) | Sur 7 jours, les 11 échecs de runs viennent tous du fournisseur : quota gratuit, clé, crédit. Aucun ne vient des agents (page Organisation › Outils des agents › Fiabilité) | Régler `LLM_UPSTREAM` et les routes par palier ; une chaîne de repli entre deux fournisseurs si tu en prends deux |
| **Fusionner `refonte`** dans `local-opencode-engine`, puis dans `main` | La branche n'est pas poussée, à ta demande | Pousser, ouvrir la PR, laisser la CI tourner |
| **Purger les CV de l'historique git** (`Alternances_Marc/`) | Ils ne sont plus suivis, mais restent dans l'historique poussé sur GitHub | `git filter-repo` puis un force push : il réécrit l'historique de toutes les branches |
| **Archiver 51 tables** (`inutiles/migrations-a-valider/archive_unused_tables.sql`) | Elles passent dans un schéma `inutiles`, sans suppression. Vérifiée sur une base neuve, mais pas appliquée | La copier dans `supabase/migrations`, avec le numéro suivant |

## 2. Les équipes, une vraie table (fait le 24/11/2026, migration 0322)

Fait : `agent_teams` et `agent_team_members`, `agent_teams_save` comme écriture (front `updateTeams`, backend `deployTeam`), `settings.teams` en projection recalculée par la base, l'ancien code qui écrit `settings.teams` appliqué aux tables. Vérifié sur une copie de la base locale : 6 équipes et 14 appartenances reprises. Fait aussi : les lecteurs passent par les tables, `loadTeams` côté serveur (`backend/src/edge/_shared/agent-teams.ts` : conscience de soi, planification des missions, passage de main, Teamz, machines) et `fetchTeams` / `useTeams` côté front (clé `["agent_teams", espace]`). Reste, une version plus tard : ne plus écrire `settings.teams` depuis la page Réglages, puis retirer la projection et ses déclencheurs. La clé étrangère depuis `team_machines` n'est pas posée : une machine donnée à un seul agent y porte `team_id = 'agent-<id>'`.

Le plan d'origine :

**Aujourd'hui.** Une équipe est un élément du tableau `service_dashboards.settings.teams` (JSON). Cela pose quatre problèmes :
- **Écrasements.** Deux personnes qui modifient les réglages du même espace en même temps : la dernière écriture efface les équipes de l'autre.
- **Pas de clé étrangère.** Un agent supprimé reste dans `agent_ids`. Et `team_machines.team_id` est un texte qui ne référence rien.
- **Pas de droits par équipe.** Les règles d'accès ne peuvent pas porter sur une équipe.
- **Lecture partout.** Vingt fichiers, front et back, relisent ce JSON : `live/teams.ts`, `DashboardSettings`, les pages Machines, `team-architect`, `mission-planning`, `self-model`, `team-machine`…

**La cible.**

```sql
create table public.agent_teams (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  service_dashboard_id uuid not null references service_dashboards(id) on delete cascade,
  name text not null, color text, emoji text, focus text not null default '',
  lead_agent_id uuid references internal_agents(id) on delete set null,
  template_key text, blueprint_id uuid references agent_team_blueprints(id) on delete set null,
  playbook jsonb not null default '[]', links jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create table public.agent_team_members (
  team_id uuid references agent_teams(id) on delete cascade,
  agent_id uuid references internal_agents(id) on delete cascade,
  primary key (team_id, agent_id)
);
```

**Le passage, sans coupure.**
1. Migration : les deux tables, leurs règles d'accès (membres de l'espace) et la recopie de `settings.teams`, en gardant les identifiants actuels.
2. Une seule couche d'accès, `fetchTeams` / `saveTeam` / `deleteTeam` côté front et `loadTeams` côté backend, branchée sur les tables. Les vingt lecteurs passent par elle.
3. `team_machines.team_id` devient une clé étrangère vers `agent_teams`.
4. Une version plus tard : `settings.teams` n'est plus écrit, puis il est retiré.

Effort estimé : 2 à 3 jours, avec un test e2e qui recopie le JSON et relit les équipes.

## 3. Une seule unité de travail

**Aujourd'hui.** Quatre tables décrivent « du travail » :
- `pj_issues` : le suivi façon Plane, 20 fichiers ;
- `internal_agent_missions` : la consigne qu'exécute un agent, 20 fichiers, déjà reliée à un item par `pj_issue_id` ;
- `service_room_missions` : les missions d'une salle, 5 fichiers ;
- `agent_tasks` : 5 fichiers.

L'interface dit « Missions » pour les items du suivi, et « mission » pour la consigne d'un agent.

**La cible.**
- **Mission** (dans l'interface) = un item du suivi (`pj_issues`) : ce qu'une personne ou un agent doit faire.
- **Exécution** = la consigne d'un agent pour cette mission (`internal_agent_missions`, une par tentative planifiée) et ses runs.
- `service_room_missions` rejoint `internal_agent_missions`, avec une colonne `room_id`.
- `agent_tasks` est absorbée par les sous-items du suivi, ou archivée si elle n'est plus écrite.

Effort estimé : 3 à 4 jours. À faire après les équipes, qui en sont un prérequis : une mission est confiée à un agent ou à une équipe.

## 4. Séparer l'API des workers d'agents

**Aujourd'hui.** Un seul processus sert l'API, l'interface Supabase et le moteur OpenCode, dont les sessions vivent dans un SQLite local. Le chart impose donc un seul réplica (`d253e4c`). Cela suffit pour une installation, pas pour une montée en charge.

**La cible.**
- `BACKEND_ROLE=api|worker|all` (`all` par défaut, comme aujourd'hui).
- Les workers portent le harnais. Un run est attribué par bail, avec `internal_agent_runs.worker_id` et `lease_until`, prolongé tant que le worker vit. Un bail expiré est repris par un autre worker, qui reprend la session depuis son disque, ou la relance.
- Les messages pendant un tour et les décisions d'approbation passent par `LISTEN/NOTIFY` vers le worker qui porte le run.
- Le chart a un Deployment `api` (N réplicas) et un StatefulSet `worker`, avec un volume par worker.

Effort estimé : une semaine, dont la moitié en tests de reprise (worker tué en plein outil, en pleine approbation).

## 5. Ordre recommandé

1. Le modèle payant : c'est ce qui fera passer les runs de 56 % à plus de 90 % de réussite. Le reste n'y change rien.
2. La fusion de `refonte`, pour que la CI tourne sur chaque changement.
3. Les équipes en table, puis l'unité de travail.
4. La séparation API/workers, quand une installation dépassera un processus.

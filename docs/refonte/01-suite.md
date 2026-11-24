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

Analyse refaite le 24/11/2026 sur la base locale. Elle corrige le plan d'origine.

**Les quatre tables.**
- `pj_projects` (6) : ce que l'interface appelle **Missions** (Travail › Missions). Le cadrage par l'équipe (0295, `mission-planning.ts`) y écrit son plan.
- `pj_issues` (60) : les **work items** d'une mission, avec dépendances (`pj_issue_relations`), équipe et estimation.
- `internal_agent_missions` (61, dont 47 reliées à un item par `pj_issue_id`) : la consigne qu'exécute un agent, une fois ou de façon récurrente. Ce n'est pas un doublon, c'est l'exécution d'un item par un agent.
- `agent_tasks` (8) : les suites notées par les agents (outil `create_task`), qu'**aucun écran ne lisait**. **Corrigé** : `create_task` crée un item dans la mission « Suites à donner » de l'espace, sans doublon (`agent-todo.ts`). La table n'est plus écrite ; elle peut rejoindre `archive_unused_tables.sql`.

**Le vrai doublon : les missions de room (fusionné, voir plus bas).** `service_room_missions` (1) + `service_room_tasks` (5) + jalons, pilotés par `room-orchestrator.ts` (1 200 lignes). Quand l'assistant d'une room juge qu'une demande est un travail à plusieurs, il la découpe en jalons et tâches avec dépendances, les confie aux agents, puis avance la frontière. C'est ce que fait déjà le cadrage d'une mission (`mission-planning.ts`), sur `pj_projects` et `pj_issues`. Deux moteurs de plan, deux kanbans, deux endroits où chercher le travail.

**Fait le 24/11/2026 (migration 0326), à ta demande.** Une mission de room est une mission du suivi :
- `pj_projects.room_id` désigne la room qui la pilote ; `execution_status`, `progress`, `started_at`, `completed_at` décrivent son exécution. Ses jalons sont des `pj_modules`, ses tâches des `pj_issues` (agent dans `pj_issue_agents`, jalon dans `pj_module_issues`, dépendances en `blocked_by`), et `pj_issues.run_status` porte l'état d'exécution. Le journal de pilotage est `pj_mission_events`.
- `run_status` et l'état du suivi restent d'accord dans les deux sens : déplacer une carte dans Work items est une consigne. « À faire » relance la tâche, « Terminé » la clôt, « Annulé » la passe en ignorée.
- Le pilote reste celui des rooms (`room-orchestrator.ts` : frontière des dépendances, résultats transmis, rattrapage des runs morts, replanification, compte rendu). Seule sa couche de stockage a changé (`loadMission`, `loadTasks`, `patchTask`). Le tableau de la room n'a pas changé, ses fonctions de lecture lisent le suivi.
- Dans Travail › Missions, une mission de room montre « Pilotage » au lieu de « Cadrage » : la room, l'avancement, le journal, et un lien pour ouvrir la room.
- Reprise : chaque mission, jalon, tâche et évènement garde son identifiant, donc les messages de room restent liés. En local : 1 mission (TNP), 5 tâches, 3 jalons, 3 évènements. Une tâche de room n'émet pas `WORK_ITEM_CREATED`, puisque son agent est déjà lancé par la room.
- Ne sont plus écrites : `service_room_missions`, `service_room_milestones`, `service_room_tasks`, `service_room_mission_events`, et `agent_tasks`. À ajouter à `archive_unused_tables.sql` une version plus tard (`room_missions_copy_to_tracker` les lit encore).

**Les missions cadrées aussi (fait le 24/11/2026, migration 0329).** Au lancement, une mission cadrée (0295) reçoit sa room (son équipe et l'assistant du service), et ce pilote exécute ses tâches feuilles. Avant, la file autonome les lançait sans transmettre les résultats, et rien ne les fermait. Un item découpé se ferme avec ses sous-tâches, et la file autonome ignore les tâches pilotées (sinon une tâche datée partait deux fois). Le panneau Pilotage montre aussi la concertation du cadrage. Une mission sans espace garde la file autonome.

**Vocabulaire (fait le 24/11/2026).** L'interface dit **Mission › Tâches** partout : suivi, documentation intégrée, panneaux des agents, analyses, avec les accords. Les noms d'outils des modèles (`create_work_item`) ne changent pas.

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

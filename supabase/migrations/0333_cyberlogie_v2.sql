-- 0333_cyberlogie_v2.sql
-- Cyberlogie V2 : le pilote (discussion avec l'équipe), la chaîne d'agents
-- (dépendances entre tâches, tentatives, relecture par l'agent relecteur), les
-- mises à jour du template, les releases, les analyses de sécurité, les
-- migrations destructives et les sauvegardes avant déploiement.

-- ── 1. Les tâches : nature, dépendances, tentatives, relecture IA ───────────
alter table public.cl_tasks add column if not exists kind text not null default 'feature';
alter table public.cl_tasks drop constraint if exists cl_tasks_kind_check;
alter table public.cl_tasks add constraint cl_tasks_kind_check check (kind in ('feature', 'fix', 'upgrade'));
-- Les tâches qui doivent être fusionnées avant celle-ci.
alter table public.cl_tasks add column if not exists depends_on uuid[] not null default '{}';
-- Les reprises automatiques (CI rouge, relecture, conflit) déjà faites.
alter table public.cl_tasks add column if not exists attempts integer not null default 0;
-- { verdict: approve|changes, summary, comments: [{ file, line, severity, comment }], agent_id, at }
alter table public.cl_tasks add column if not exists ai_review jsonb;
-- Les fichiers de migration de la branche qui suppriment ou réécrivent des données.
alter table public.cl_tasks add column if not exists destructive_migrations text[] not null default '{}';
-- Pour une mise à jour du template : la version visée.
alter table public.cl_tasks add column if not exists template_version text;

alter table public.cl_task_events drop constraint if exists cl_task_events_kind_check;
alter table public.cl_task_events add constraint cl_task_events_kind_check
  check (kind in ('info', 'status', 'text', 'tool', 'error', 'review'));

-- ── 2. Les specs : validées par une personne avant de lancer les tâches ─────
alter table public.cl_specs drop constraint if exists cl_specs_status_check;
alter table public.cl_specs add constraint cl_specs_status_check check (status in ('drafting', 'ready', 'approved', 'failed'));
alter table public.cl_specs add column if not exists approved_by uuid references auth.users(id) on delete set null;
alter table public.cl_specs add column if not exists approved_at timestamptz;

-- ── 3. Les déploiements : release, sauvegarde préalable, migrations destructives ──
alter table public.cl_deployments add column if not exists release_id uuid;
alter table public.cl_deployments add column if not exists backup_file text;
alter table public.cl_deployments add column if not exists destructive text[] not null default '{}';

-- ── 4. Les releases : une version nommée de main (tag git) et ses notes ────
create table if not exists public.cl_releases (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  version text not null,
  sha text not null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (app_id, version)
);
create index if not exists cl_releases_app_idx on public.cl_releases(app_id, created_at desc);

-- ── 5. Les analyses de sécurité (dépendances, secrets, noyau, variables) ────
create table if not exists public.cl_scans (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  sha text,
  status text not null default 'running' check (status in ('running', 'passed', 'warning', 'failed')),
  -- [{ check, severity: critical|high|medium|low|info, title, detail, file }]
  findings jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists cl_scans_app_idx on public.cl_scans(app_id, created_at desc);

-- ── 6. Le pilote : la discussion avec l'équipe de l'application ────────────
create table if not exists public.cl_messages (
  id bigserial primary key,
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  -- Les actions faites pendant le tour : [{ name, args, result }]
  actions jsonb not null default '[]'::jsonb,
  user_id uuid references auth.users(id) on delete set null,
  agent_id uuid references public.internal_agents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cl_messages_app_idx on public.cl_messages(app_id, id);

-- ── 7. Le travail des agents dans leur historique de Cyberpo ───────────────
-- Chaque passage d'un agent sur une tâche est un run « cyberlogie » : il
-- apparaît dans la fiche de l'agent (runs, coût, réussite), créé directement
-- en « running » (le planificateur ne reprend que les runs « queued »).
alter table public.internal_agent_runs drop constraint if exists internal_agent_runs_run_kind_check;
alter table public.internal_agent_runs add constraint internal_agent_runs_run_kind_check
  check (run_kind in ('primary', 'subagent', 'report', 'cyberlogie'));
alter table public.cl_tasks add column if not exists run_id uuid references public.internal_agent_runs(id) on delete set null;

-- ── 8. Lecture : les membres de l'espace de travail ────────────────────────
alter table public.cl_releases enable row level security;
alter table public.cl_scans enable row level security;
alter table public.cl_messages enable row level security;

drop policy if exists cl_releases_select on public.cl_releases;
create policy cl_releases_select on public.cl_releases for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_scans_select on public.cl_scans;
create policy cl_scans_select on public.cl_scans for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_messages_select on public.cl_messages;
create policy cl_messages_select on public.cl_messages for select using (public.cl_can_read_app(app_id));

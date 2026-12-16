-- 0332_cyberlogie.sql
-- Cyberlogie, le deuxième outil de la suite Cyber : des applications (SaaS)
-- construites par les agents de Cyberpo, toujours à partir d'un template
-- (cyberlogie/templates), avec leur dépôt git (Gitea intégré, ou local), leur
-- CI, leurs environnements, leurs déploiements, leurs domaines et leurs
-- variables. Le code : backend/src/cyberlogie ; l'API : /cyberlogie/v1.
--
-- Écritures : le backend seulement (clé de service). Les membres de l'espace
-- de travail lisent (RLS), l'application passe par l'API.

-- ── 1. Les cibles de déploiement (la formule) ───────────────────────────────
-- local       : Cyber Cloud en local (processus sur la machine du backend)
-- kubernetes  : OVH Managed Kubernetes (formule cloud) ou le cluster du client
-- compose     : un hôte Docker du client
create table if not exists public.cl_targets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  kind text not null default 'local' check (kind in ('local', 'kubernetes', 'compose')),
  formula text not null default 'cloud' check (formula in ('cloud', 'self_hosted')),
  -- kubernetes : { namespace_prefix, registry, ingress_class, cluster_issuer, base_domain }
  config jsonb not null default '{}'::jsonb,
  -- Le kubeconfig ou la clé SSH, chiffrés (_shared/crypto.ts) ; jamais relus par l'app.
  secret_ciphertext text,
  secret_iv text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cl_targets_ws_idx on public.cl_targets(workspace_id);

-- ── 2. Les applications ─────────────────────────────────────────────────────
create table if not exists public.cl_apps (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  name text not null,
  slug text not null,
  description text,
  template text not null default 'cyber-base',
  template_version text not null default '1.0.0',
  status text not null default 'creating'
    check (status in ('creating', 'ready', 'error', 'archived')),
  status_detail text,
  default_branch text not null default 'main',
  -- local : un dépôt git sur la machine ; gitea : le Gitea intégré (remote).
  git_provider text not null default 'local' check (git_provider in ('local', 'gitea')),
  git_remote text,
  git_web_url text,
  formula text not null default 'cloud' check (formula in ('cloud', 'self_hosted')),
  target_id uuid references public.cl_targets(id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug)
);
create index if not exists cl_apps_ws_idx on public.cl_apps(workspace_id, created_at desc);

-- ── 3. L'équipe : des agents de Cyberpo, chacun avec un rôle ────────────────
create table if not exists public.cl_app_agents (
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  agent_id uuid not null references public.internal_agents(id) on delete cascade,
  role text not null default 'fullstack'
    check (role in ('product', 'architect', 'frontend', 'backend', 'fullstack', 'qa', 'devops', 'reviewer')),
  created_at timestamptz not null default now(),
  primary key (app_id, agent_id)
);

-- ── 4. Les specs : un brief, la spec écrite par l'agent produit, ses tâches ──
create table if not exists public.cl_specs (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  brief text not null,
  content text,
  status text not null default 'drafting' check (status in ('drafting', 'ready', 'failed')),
  agent_id uuid references public.internal_agents(id) on delete set null,
  error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cl_specs_app_idx on public.cl_specs(app_id, created_at desc);

-- ── 5. Les tâches : un agent, une branche, un résultat à valider ────────────
create table if not exists public.cl_tasks (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  spec_id uuid references public.cl_specs(id) on delete set null,
  title text not null,
  prompt text not null,
  role text not null default 'fullstack',
  agent_id uuid references public.internal_agents(id) on delete set null,
  status text not null default 'queued'
    check (status in ('draft', 'queued', 'running', 'checking', 'review', 'merged', 'failed', 'rejected', 'cancelled')),
  position integer not null default 0,
  branch text,
  base_sha text,
  head_sha text,
  summary text,
  files_changed integer not null default 0,
  insertions integer not null default 0,
  deletions integer not null default 0,
  -- Les fichiers du noyau verrouillé que le diff touche (cyber.yaml → locked).
  locked_violations text[] not null default '{}',
  ci_run_id uuid,
  model text,
  cost_usd numeric not null default 0,
  error text,
  review_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cl_tasks_app_idx on public.cl_tasks(app_id, created_at desc);
create index if not exists cl_tasks_status_idx on public.cl_tasks(status);

create table if not exists public.cl_task_events (
  id bigserial primary key,
  task_id uuid not null references public.cl_tasks(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null default 'info' check (kind in ('info', 'status', 'text', 'tool', 'error')),
  text text not null,
  data jsonb
);
create index if not exists cl_task_events_task_idx on public.cl_task_events(task_id, id);

-- ── 6. La CI : les étapes de cyber.yaml sur un commit ───────────────────────
create table if not exists public.cl_ci_runs (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  task_id uuid references public.cl_tasks(id) on delete set null,
  ref text not null,
  sha text,
  trigger text not null default 'manual' check (trigger in ('task', 'push', 'manual', 'deploy')),
  status text not null default 'queued' check (status in ('queued', 'running', 'passed', 'failed', 'cancelled')),
  -- [{ name, run, status, duration_ms, output }]
  steps jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cl_ci_runs_app_idx on public.cl_ci_runs(app_id, created_at desc);

-- ── 7. Les environnements et leurs déploiements ─────────────────────────────
create table if not exists public.cl_environments (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  kind text not null check (kind in ('preview', 'staging', 'production')),
  name text not null,
  branch text not null default 'main',
  status text not null default 'stopped'
    check (status in ('stopped', 'starting', 'running', 'deploying', 'failed')),
  url text,
  port integer,
  current_deployment_id uuid,
  target_id uuid references public.cl_targets(id) on delete set null,
  auto_deploy boolean not null default false,
  requires_approval boolean not null default false,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (app_id, name)
);

create table if not exists public.cl_deployments (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  environment_id uuid not null references public.cl_environments(id) on delete cascade,
  sha text,
  ref text,
  status text not null default 'queued'
    check (status in ('awaiting_approval', 'queued', 'building', 'migrating', 'starting', 'live', 'failed', 'superseded', 'cancelled')),
  log text not null default '',
  url text,
  rollback_of uuid references public.cl_deployments(id) on delete set null,
  requested_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cl_deployments_env_idx on public.cl_deployments(environment_id, created_at desc);

-- ── 8. Les domaines ─────────────────────────────────────────────────────────
create table if not exists public.cl_domains (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  environment_id uuid not null references public.cl_environments(id) on delete cascade,
  hostname text not null unique,
  status text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  verification_token text not null,
  verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

-- ── 9. Les variables d'environnement (valeurs chiffrées, jamais montrées aux agents) ──
create table if not exists public.cl_env_vars (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  -- null : tous les environnements.
  environment_id uuid references public.cl_environments(id) on delete cascade,
  key text not null check (key ~ '^[A-Z][A-Z0-9_]*$'),
  value_ciphertext text not null,
  value_iv text not null,
  is_secret boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists cl_env_vars_key_uidx
  on public.cl_env_vars(app_id, coalesce(environment_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

-- ── 10. Lecture : les membres de l'espace de travail ────────────────────────
create or replace function public.cl_can_read_app(p_app uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.cl_apps a
      join public.workspace_members wm on wm.workspace_id = a.workspace_id
     where a.id = p_app and wm.user_id = auth.uid()
  );
$$;
grant execute on function public.cl_can_read_app(uuid) to authenticated;

alter table public.cl_targets enable row level security;
alter table public.cl_apps enable row level security;
alter table public.cl_app_agents enable row level security;
alter table public.cl_specs enable row level security;
alter table public.cl_tasks enable row level security;
alter table public.cl_task_events enable row level security;
alter table public.cl_ci_runs enable row level security;
alter table public.cl_environments enable row level security;
alter table public.cl_deployments enable row level security;
alter table public.cl_domains enable row level security;
alter table public.cl_env_vars enable row level security;

drop policy if exists cl_targets_select on public.cl_targets;
create policy cl_targets_select on public.cl_targets for select using (public.is_workspace_member(workspace_id));
drop policy if exists cl_apps_select on public.cl_apps;
create policy cl_apps_select on public.cl_apps for select using (public.is_workspace_member(workspace_id));
drop policy if exists cl_app_agents_select on public.cl_app_agents;
create policy cl_app_agents_select on public.cl_app_agents for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_specs_select on public.cl_specs;
create policy cl_specs_select on public.cl_specs for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_tasks_select on public.cl_tasks;
create policy cl_tasks_select on public.cl_tasks for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_task_events_select on public.cl_task_events;
create policy cl_task_events_select on public.cl_task_events for select
  using (exists (select 1 from public.cl_tasks t where t.id = task_id and public.cl_can_read_app(t.app_id)));
drop policy if exists cl_ci_runs_select on public.cl_ci_runs;
create policy cl_ci_runs_select on public.cl_ci_runs for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_environments_select on public.cl_environments;
create policy cl_environments_select on public.cl_environments for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_deployments_select on public.cl_deployments;
create policy cl_deployments_select on public.cl_deployments for select using (public.cl_can_read_app(app_id));
drop policy if exists cl_domains_select on public.cl_domains;
create policy cl_domains_select on public.cl_domains for select using (public.cl_can_read_app(app_id));
-- Les variables : pas de lecture directe (les valeurs passent par l'API, masquées).

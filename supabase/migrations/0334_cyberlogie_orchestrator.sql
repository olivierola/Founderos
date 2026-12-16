-- 0334_cyberlogie_orchestrator.sql
-- Cyberlogie : l'agent orchestrateur et les images.
--
--   · Les missions : une demande de la personne devient un plan d'étapes
--     confiées aux agents de l'équipe, avec leurs dépendances. L'orchestrateur
--     les suit, réagit aux échecs et rend compte dans la discussion.
--   · Les images : maquettes, captures, croquis, logos joints à la discussion.
--     Un modèle de vision les décrit pour les agents (mise en page, couleurs,
--     textes, composants) : la description part avec les tâches.
--   · run_kind : « cyberlogie » et « cyberbuild » (la contrainte de 0333 n'était
--     plus en place sur certaines bases : les runs Cyberpo échouaient).

-- ── 1. Les runs des agents dans Cyberpo ─────────────────────────────────────
alter table public.internal_agent_runs drop constraint if exists internal_agent_runs_run_kind_check;
alter table public.internal_agent_runs add constraint internal_agent_runs_run_kind_check
  check (run_kind in ('primary', 'subagent', 'report', 'cyberlogie', 'cyberbuild'));

-- ── 2. Le rôle d'orchestrateur dans l'équipe ───────────────────────────────
alter table public.cl_app_agents drop constraint if exists cl_app_agents_role_check;
alter table public.cl_app_agents add constraint cl_app_agents_role_check
  check (role in ('orchestrator', 'product', 'architect', 'frontend', 'backend', 'fullstack', 'qa', 'devops', 'reviewer'));

-- ── 3. Les images (références) ─────────────────────────────────────────────
-- app_id nul : une image jointe sur l'accueil, avant que l'application existe.
create table if not exists public.cl_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  app_id uuid references public.cl_apps(id) on delete cascade,
  kind text not null default 'reference' check (kind in ('reference', 'screenshot')),
  name text not null,
  mime text not null,
  size integer not null default 0,
  width integer,
  height integer,
  -- Le fichier, relatif au dossier de données de Cyberlogie.
  file text not null,
  status text not null default 'analyzing' check (status in ('analyzing', 'ready', 'failed')),
  -- Ce que le modèle de vision a vu, écrit pour les agents.
  description text,
  palette text[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cl_assets_app_idx on public.cl_assets(app_id, created_at desc);
create index if not exists cl_assets_ws_idx on public.cl_assets(workspace_id, created_at desc);

-- ── 4. Les missions de l'orchestrateur ─────────────────────────────────────
create table if not exists public.cl_missions (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.cl_apps(id) on delete cascade,
  title text not null,
  goal text not null,
  status text not null default 'running'
    check (status in ('running', 'blocked', 'review', 'done', 'failed', 'cancelled')),
  -- L'agent orchestrateur.
  agent_id uuid references public.internal_agents(id) on delete set null,
  asset_ids uuid[] not null default '{}',
  -- Le journal de l'orchestrateur : [{ at, text }]
  notes jsonb not null default '[]'::jsonb,
  summary text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists cl_missions_app_idx on public.cl_missions(app_id, created_at desc);

alter table public.cl_tasks add column if not exists mission_id uuid references public.cl_missions(id) on delete set null;
alter table public.cl_tasks add column if not exists step_key text;
alter table public.cl_tasks add column if not exists asset_ids uuid[] not null default '{}';
create index if not exists cl_tasks_mission_idx on public.cl_tasks(mission_id);

-- ── 5. La discussion : images jointes, comptes rendus de l'orchestrateur ───
alter table public.cl_messages add column if not exists asset_ids uuid[] not null default '{}';
alter table public.cl_messages add column if not exists mission_id uuid references public.cl_missions(id) on delete set null;
alter table public.cl_messages add column if not exists kind text not null default 'reply';
alter table public.cl_messages drop constraint if exists cl_messages_kind_check;
alter table public.cl_messages add constraint cl_messages_kind_check check (kind in ('reply', 'update'));

-- ── 6. Lecture : les membres de l'espace de travail ────────────────────────
alter table public.cl_assets enable row level security;
alter table public.cl_missions enable row level security;

drop policy if exists cl_assets_select on public.cl_assets;
create policy cl_assets_select on public.cl_assets for select using (public.is_workspace_member(workspace_id));
drop policy if exists cl_missions_select on public.cl_missions;
create policy cl_missions_select on public.cl_missions for select using (public.cl_can_read_app(app_id));

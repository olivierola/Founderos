-- 0335_cyberbuild.sql
-- Cyberbuild, le troisième outil de la suite Cyber : créer de tout avec les
-- agents de Cyberpo. Design graphique, dessin technique, marketing, affiches,
-- schémas, 3D, illustrations : un projet réunit des œuvres (des plans de
-- travail versionnés), une charte, des images de référence et une équipe
-- d'agents menée par un directeur artistique (l'orchestrateur).
--
-- Le code : backend/src/cyberbuild ; l'API : /cyberbuild/v1. Écritures : le
-- backend seulement (clé de service) ; les membres de l'espace de travail lisent.

-- ── 1. Les projets ──────────────────────────────────────────────────────────
create table if not exists public.cb_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  name text not null,
  slug text not null,
  description text,
  discipline text not null default 'mixed'
    check (discipline in ('graphic', 'technical', 'marketing', 'poster', 'diagram', '3d', 'illustration', 'mixed')),
  -- La charte : { colors: [{ name, hex }], fonts: { heading, body }, logo_asset_id, tone, rules }
  brand jsonb not null default '{}'::jsonb,
  -- { brief, brief_sent, autopilot: { critique, revise_on_critique, min_score, variants } }
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'ready' check (status in ('ready', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug)
);
create index if not exists cb_projects_ws_idx on public.cb_projects(workspace_id, created_at desc);

-- ── 2. L'équipe : des agents de Cyberpo, chacun avec un rôle de création ────
create table if not exists public.cb_project_agents (
  project_id uuid not null references public.cb_projects(id) on delete cascade,
  agent_id uuid not null references public.internal_agents(id) on delete cascade,
  role text not null default 'designer'
    check (role in ('director', 'designer', 'illustrator', 'drafter', 'marketer', 'copywriter', 'modeler', 'critic')),
  created_at timestamptz not null default now(),
  primary key (project_id, agent_id)
);

-- ── 3. Les œuvres et leurs versions ─────────────────────────────────────────
-- format : svg (vectoriel : logos, affiches, plans cotés, illustrations),
-- html (visuels marketing, mises en page), diagram (Mermaid), scene3d (scène
-- JSON rendue en 3D), image (une image générée ou importée).
create table if not exists public.cb_artifacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cb_projects(id) on delete cascade,
  name text not null,
  format text not null check (format in ('svg', 'html', 'diagram', 'scene3d', 'image')),
  discipline text not null default 'graphic',
  width numeric,
  height numeric,
  unit text not null default 'px' check (unit in ('px', 'mm')),
  preset text,
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'archived')),
  version integer not null default 0,
  -- Une déclinaison : l'œuvre dont elle part.
  parent_id uuid references public.cb_artifacts(id) on delete set null,
  position integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cb_artifacts_project_idx on public.cb_artifacts(project_id, position, created_at);

create table if not exists public.cb_versions (
  id bigserial primary key,
  artifact_id uuid not null references public.cb_artifacts(id) on delete cascade,
  version integer not null,
  content text not null default '',
  note text,
  job_id uuid,
  agent_id uuid references public.internal_agents(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (artifact_id, version)
);

-- ── 4. Les missions du directeur artistique ─────────────────────────────────
create table if not exists public.cb_missions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cb_projects(id) on delete cascade,
  title text not null,
  goal text not null,
  status text not null default 'running'
    check (status in ('running', 'blocked', 'review', 'done', 'failed', 'cancelled')),
  agent_id uuid references public.internal_agents(id) on delete set null,
  asset_ids uuid[] not null default '{}',
  notes jsonb not null default '[]'::jsonb,
  summary text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists cb_missions_project_idx on public.cb_missions(project_id, created_at desc);

-- ── 5. Les travaux : un agent, une œuvre (créée ou reprise), une critique ───
create table if not exists public.cb_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.cb_projects(id) on delete cascade,
  mission_id uuid references public.cb_missions(id) on delete set null,
  step_key text,
  title text not null,
  prompt text not null,
  role text not null default 'designer',
  agent_id uuid references public.internal_agents(id) on delete set null,
  -- L'œuvre visée (reprise) ou produite.
  artifact_id uuid references public.cb_artifacts(id) on delete set null,
  status text not null default 'queued'
    check (status in ('draft', 'queued', 'running', 'review', 'approved', 'failed', 'rejected', 'cancelled')),
  depends_on uuid[] not null default '{}',
  asset_ids uuid[] not null default '{}',
  -- Les versions produites : [{ artifact_id, version }]
  outputs jsonb not null default '[]'::jsonb,
  summary text,
  error text,
  -- { score (0-10), verdict: approve|changes, summary, comments: [{ severity, comment }], agent_name, at }
  critique jsonb,
  review_note text,
  attempts integer not null default 0,
  model text,
  cost_usd numeric not null default 0,
  run_id uuid references public.internal_agent_runs(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cb_jobs_project_idx on public.cb_jobs(project_id, created_at desc);
create index if not exists cb_jobs_status_idx on public.cb_jobs(status);
create index if not exists cb_jobs_mission_idx on public.cb_jobs(mission_id);

create table if not exists public.cb_job_events (
  id bigserial primary key,
  job_id uuid not null references public.cb_jobs(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null default 'info' check (kind in ('info', 'status', 'text', 'tool', 'error', 'review')),
  text text not null,
  data jsonb
);
create index if not exists cb_job_events_job_idx on public.cb_job_events(job_id, id);

-- ── 6. La discussion avec le directeur artistique ───────────────────────────
create table if not exists public.cb_messages (
  id bigserial primary key,
  project_id uuid not null references public.cb_projects(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  kind text not null default 'reply' check (kind in ('reply', 'update')),
  content text not null default '',
  actions jsonb not null default '[]'::jsonb,
  asset_ids uuid[] not null default '{}',
  mission_id uuid references public.cb_missions(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  agent_id uuid references public.internal_agents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cb_messages_project_idx on public.cb_messages(project_id, id);

-- ── 7. Les images : références, logos, images générées, rendus ──────────────
create table if not exists public.cb_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.cb_projects(id) on delete cascade,
  kind text not null default 'reference' check (kind in ('reference', 'logo', 'generated', 'render', 'snapshot')),
  name text not null,
  mime text not null,
  size integer not null default 0,
  width integer,
  height integer,
  file text not null,
  status text not null default 'ready' check (status in ('analyzing', 'ready', 'failed')),
  description text,
  palette text[] not null default '{}',
  -- Pour une image générée : la consigne et le modèle.
  prompt text,
  model text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cb_assets_project_idx on public.cb_assets(project_id, created_at desc);

-- ── 8. Les remarques posées sur une œuvre (épingles) ────────────────────────
create table if not exists public.cb_comments (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references public.cb_artifacts(id) on delete cascade,
  version integer,
  -- La position de l'épingle, en fraction de la largeur et de la hauteur.
  x numeric,
  y numeric,
  -- L'élément visé (sélecteur), s'il y en a un.
  target text,
  text text not null,
  resolved boolean not null default false,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cb_comments_artifact_idx on public.cb_comments(artifact_id, created_at);

-- ── 9. Lecture : les membres de l'espace de travail ────────────────────────
create or replace function public.cb_can_read_project(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.cb_projects p
      join public.workspace_members wm on wm.workspace_id = p.workspace_id
     where p.id = p_project and wm.user_id = auth.uid()
  );
$$;
grant execute on function public.cb_can_read_project(uuid) to authenticated;

alter table public.cb_projects enable row level security;
alter table public.cb_project_agents enable row level security;
alter table public.cb_artifacts enable row level security;
alter table public.cb_versions enable row level security;
alter table public.cb_missions enable row level security;
alter table public.cb_jobs enable row level security;
alter table public.cb_job_events enable row level security;
alter table public.cb_messages enable row level security;
alter table public.cb_assets enable row level security;
alter table public.cb_comments enable row level security;

drop policy if exists cb_projects_select on public.cb_projects;
create policy cb_projects_select on public.cb_projects for select using (public.is_workspace_member(workspace_id));
drop policy if exists cb_project_agents_select on public.cb_project_agents;
create policy cb_project_agents_select on public.cb_project_agents for select using (public.cb_can_read_project(project_id));
drop policy if exists cb_artifacts_select on public.cb_artifacts;
create policy cb_artifacts_select on public.cb_artifacts for select using (public.cb_can_read_project(project_id));
drop policy if exists cb_versions_select on public.cb_versions;
create policy cb_versions_select on public.cb_versions for select
  using (exists (select 1 from public.cb_artifacts a where a.id = artifact_id and public.cb_can_read_project(a.project_id)));
drop policy if exists cb_missions_select on public.cb_missions;
create policy cb_missions_select on public.cb_missions for select using (public.cb_can_read_project(project_id));
drop policy if exists cb_jobs_select on public.cb_jobs;
create policy cb_jobs_select on public.cb_jobs for select using (public.cb_can_read_project(project_id));
drop policy if exists cb_job_events_select on public.cb_job_events;
create policy cb_job_events_select on public.cb_job_events for select
  using (exists (select 1 from public.cb_jobs j where j.id = job_id and public.cb_can_read_project(j.project_id)));
drop policy if exists cb_messages_select on public.cb_messages;
create policy cb_messages_select on public.cb_messages for select using (public.cb_can_read_project(project_id));
drop policy if exists cb_assets_select on public.cb_assets;
create policy cb_assets_select on public.cb_assets for select using (public.is_workspace_member(workspace_id));
drop policy if exists cb_comments_select on public.cb_comments;
create policy cb_comments_select on public.cb_comments for select
  using (exists (select 1 from public.cb_artifacts a where a.id = artifact_id and public.cb_can_read_project(a.project_id)));

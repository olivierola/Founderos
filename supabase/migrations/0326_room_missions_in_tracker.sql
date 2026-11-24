-- 0326_room_missions_in_tracker.sql
-- Les missions de room deviennent des missions du suivi.
--
-- Jusqu'ici, deux modèles décrivaient un travail découpé et réparti entre des
-- agents :
--   - le suivi : pj_projects (Travail › Missions), pj_issues (ses items, avec
--     dépendances, équipes, agents), pj_modules ;
--   - les rooms : service_room_missions, service_room_tasks,
--     service_room_milestones, service_room_mission_events (0179).
-- Une mission décidée dans une room n'apparaissait donc pas dans Travail ›
-- Missions, et ses tâches n'étaient pas des items.
--
-- Désormais, une mission de room EST une mission du suivi :
--   - pj_projects.room_id : la room qui la pilote ; execution_status, progress,
--     started_at, completed_at : son exécution ;
--   - ses jalons sont des pj_modules, ses tâches des pj_issues (agent dans
--     pj_issue_agents, jalon dans pj_module_issues, dépendances en relations
--     blocked_by) ;
--   - pj_issues.run_status (et run_id, result_summary…) : l'état d'exécution
--     d'un item piloté. Il est tenu en accord avec l'état du suivi (state_id),
--     dans les deux sens : déplacer la carte dans le suivi est une consigne ;
--   - le journal de pilotage : pj_mission_events.
-- Le pilote reste celui des rooms (room-orchestrator.ts) : frontière des
-- dépendances, résultats transmis aux tâches suivantes, replanification,
-- compte rendu. Il lit et écrit maintenant ces tables.
--
-- Reprise : chaque mission, jalon, tâche et évènement garde SON identifiant.
-- Les messages de room qui pointaient vers une mission ou une tâche restent
-- valides : seules leurs clés étrangères changent de cible. Les anciennes
-- tables ne sont plus écrites, ni supprimées.

-- ── 1. Les colonnes ─────────────────────────────────────────────────────────

alter table public.pj_projects
  add column if not exists room_id uuid references public.service_rooms(id) on delete set null,
  add column if not exists execution_status text
    check (execution_status in ('planning', 'running', 'paused', 'blocked', 'done', 'failed', 'cancelled')),
  add column if not exists progress integer not null default 0,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;
create index if not exists idx_pj_projects_room on public.pj_projects (room_id, created_at) where room_id is not null;
comment on column public.pj_projects.room_id is 'La room qui pilote cette mission (0326). Null : mission du suivi ordinaire.';
comment on column public.pj_projects.execution_status is 'L''exécution d''une mission pilotée (0326). Null : pas de pilotage.';

alter table public.pj_modules
  add column if not exists progress integer not null default 0;

alter table public.pj_issues
  add column if not exists run_status text
    check (run_status in ('todo', 'in_progress', 'waiting', 'review', 'blocked', 'done', 'failed', 'skipped')),
  add column if not exists run_id uuid references public.internal_agent_runs(id) on delete set null,
  add column if not exists run_message_id uuid references public.service_room_messages(id) on delete set null,
  add column if not exists result_summary text,
  add column if not exists run_started_at timestamptz,
  add column if not exists run_finished_at timestamptz;
create index if not exists idx_pj_issues_run on public.pj_issues (run_id) where run_id is not null;
create index if not exists idx_pj_issues_driven on public.pj_issues (pj_project_id) where run_status is not null;
comment on column public.pj_issues.run_status is 'L''exécution d''un item piloté par une room (0326), en accord avec state_id. Null : item ordinaire.';

-- ── 2. Le journal de pilotage ───────────────────────────────────────────────

create table if not exists public.pj_mission_events (
  id            uuid primary key default gen_random_uuid(),
  pj_project_id uuid not null references public.pj_projects(id) on delete cascade,
  pj_issue_id   uuid references public.pj_issues(id) on delete cascade,
  agent_id      uuid references public.internal_agents(id) on delete set null,
  kind          text not null check (kind in ('routed', 'planned', 'dispatched', 'waiting', 'completed', 'failed',
                                              'replanned', 'memorised', 'agent_created', 'note', 'finished')),
  message       text not null,
  payload       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists idx_pj_mission_events_project on public.pj_mission_events (pj_project_id, created_at);
create index if not exists idx_pj_mission_events_kind on public.pj_mission_events (pj_project_id, kind);

alter table public.pj_mission_events enable row level security;
drop policy if exists "mission events: members read" on public.pj_mission_events;
create policy "mission events: members read" on public.pj_mission_events for select using (
  exists (select 1 from public.pj_projects p where p.id = pj_project_id and public.is_workspace_member(p.workspace_id))
);
-- Écrit par le serveur seulement.

-- ── 3. L'accord entre run_status et l'état du suivi ─────────────────────────

-- Le groupe d'état du suivi qui correspond à un état d'exécution.
create or replace function public.pj_run_group(p_run text)
returns text language sql immutable as $$
  select case p_run
    when 'todo' then 'unstarted'
    when 'done' then 'completed'
    when 'skipped' then 'cancelled'
    else 'started'
  end
$$;

-- L'état du projet pour un groupe : le défaut s'il en fait partie, sinon le premier.
create or replace function public.pj_state_for_group(p_project uuid, p_group text)
returns uuid language sql stable as $$
  select id from public.pj_states
  where pj_project_id = p_project and "group" = p_group
  order by is_default desc, sequence asc
  limit 1
$$;

-- Avant chaque écriture d'un item piloté :
--   - run_status change seul : l'état du suivi suit (et completed_at, que le
--     déclencheur « UPDATE OF state_id » ne verrait pas : il ne regarde que
--     les colonnes écrites par la requête) ;
--   - state_id change seul (une carte déplacée dans le suivi) : run_status suit.
--     « Terminé » vaut fait, « Annulé » vaut ignoré, « À faire » ou « Backlog »
--     rend la tâche à nouveau prête ; « En cours » ne lance rien.
-- Nommé pour passer avant trg_pj_issues_completed (ordre alphabétique).
create or replace function public.pj_issues_run_sync()
returns trigger language plpgsql as $$
declare
  v_group text;
  v_state uuid;
begin
  if new.run_status is null then return new; end if;

  if tg_op = 'INSERT' then
    if new.state_id is null then
      new.state_id := public.pj_state_for_group(new.pj_project_id, public.pj_run_group(new.run_status));
    end if;
    return new;
  end if;

  if new.run_status is distinct from old.run_status and new.state_id is not distinct from old.state_id then
    v_state := public.pj_state_for_group(new.pj_project_id, public.pj_run_group(new.run_status));
    if v_state is not null and v_state is distinct from new.state_id then
      new.state_id := v_state;
      new.completed_at := case when new.run_status = 'done' then coalesce(new.completed_at, now()) else null end;
    end if;
  elsif new.state_id is distinct from old.state_id and new.run_status is not distinct from old.run_status then
    select "group" into v_group from public.pj_states where id = new.state_id;
    new.run_status := case
      when v_group = 'completed' then 'done'
      when v_group = 'cancelled' then 'skipped'
      when v_group in ('unstarted', 'backlog') then 'todo'
      else new.run_status
    end;
    if new.run_status = 'todo' and old.run_status is distinct from 'todo' then
      new.run_started_at := null;
      new.run_finished_at := null;
    elsif new.run_status in ('done', 'skipped') and old.run_status is distinct from new.run_status then
      new.run_finished_at := coalesce(new.run_finished_at, now());
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_pj_issues_a_run_sync on public.pj_issues;
create trigger trg_pj_issues_a_run_sync
  before insert or update on public.pj_issues
  for each row execute function public.pj_issues_run_sync();

-- ── 4. L'avancement d'une mission pilotée (comme 0179 pour les rooms) ───────

create or replace function public.pj_mission_rollup()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_project uuid;
  v_issue   uuid;
  v_total   int;
  v_done    int;
  v_failed  int;
  v_running int;
  v_module  record;
begin
  if tg_op = 'DELETE' then
    if old.run_status is null then return old; end if;
    v_project := old.pj_project_id; v_issue := old.id;
  elsif tg_op = 'INSERT' then
    if new.run_status is null then return new; end if;
    v_project := new.pj_project_id; v_issue := new.id;
  else
    if new.run_status is null and old.run_status is null then return new; end if;
    v_project := new.pj_project_id; v_issue := new.id;
  end if;
  if not exists (select 1 from public.pj_projects where id = v_project and execution_status is not null) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  select count(*),
         count(*) filter (where run_status in ('done', 'skipped')),
         count(*) filter (where run_status = 'failed'),
         count(*) filter (where run_status in ('in_progress', 'waiting', 'review'))
    into v_total, v_done, v_failed, v_running
    from public.pj_issues
   where pj_project_id = v_project and run_status is not null and archived_at is null;

  update public.pj_projects p set
    progress = case when v_total = 0 then 0 else (v_done * 100) / v_total end,
    execution_status = case
      when p.execution_status in ('cancelled', 'paused') then p.execution_status
      when v_total = 0 then p.execution_status
      when v_done = v_total then 'done'
      when v_failed > 0 and v_done + v_failed = v_total then 'failed'
      when v_running > 0 then 'running'
      else p.execution_status
    end,
    completed_at = case when v_total > 0 and v_done = v_total then coalesce(p.completed_at, now()) else p.completed_at end,
    updated_at = now()
  where p.id = v_project;

  -- Les jalons de l'item touché.
  for v_module in select module_id from public.pj_module_issues where issue_id = v_issue loop
    update public.pj_modules ms set
      progress = coalesce((
        select (count(*) filter (where i.run_status in ('done', 'skipped')) * 100) / nullif(count(*), 0)
        from public.pj_module_issues mi join public.pj_issues i on i.id = mi.issue_id
        where mi.module_id = ms.id and i.run_status is not null and i.archived_at is null), 0),
      status = case
        when not exists (select 1 from public.pj_module_issues mi join public.pj_issues i on i.id = mi.issue_id
                         where mi.module_id = ms.id and i.run_status is not null) then ms.status
        when not exists (select 1 from public.pj_module_issues mi join public.pj_issues i on i.id = mi.issue_id
                         where mi.module_id = ms.id and i.run_status not in ('done', 'skipped')) then 'completed'
        when exists (select 1 from public.pj_module_issues mi join public.pj_issues i on i.id = mi.issue_id
                     where mi.module_id = ms.id and i.run_status in ('in_progress', 'waiting', 'review')) then 'in-progress'
        when exists (select 1 from public.pj_module_issues mi join public.pj_issues i on i.id = mi.issue_id
                     where mi.module_id = ms.id and i.run_status = 'blocked') then 'paused'
        else ms.status
      end,
      updated_at = now()
    where ms.id = v_module.module_id;
  end loop;

  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists trg_pj_mission_rollup on public.pj_issues;
create trigger trg_pj_mission_rollup
  after insert or update or delete on public.pj_issues
  for each row execute function public.pj_mission_rollup();

-- ── 5. Un identifiant lisible et libre pour une mission ─────────────────────

-- Les initiales des mots du titre (« Plan de lancement produit » : PLP), puis
-- PLP2, PLP3… s'il est pris dans le projet.
create or replace function public.pj_identifier_for(p_project uuid, p_name text)
returns text language plpgsql as $$
declare
  v_up   text;
  v_base text;
  v_cand text;
  v_n    int := 1;
begin
  v_up := upper(translate(coalesce(p_name, ''),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ',
    'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY'));
  select string_agg(left(w, 1), '' order by k) into v_base
    from (select w, k from regexp_split_to_table(v_up, '[^A-Z0-9]+') with ordinality as s(w, k)
          where length(w) >= 3 order by k limit 4) words;
  if v_base is null or length(v_base) < 2 then
    v_base := left(regexp_replace(v_up, '[^A-Z0-9]', '', 'g'), 4);
  end if;
  if v_base is null or v_base = '' then v_base := 'MISSION'; end if;
  v_base := left(v_base, 9);
  v_cand := v_base;
  while exists (select 1 from public.pj_projects where project_id = p_project and identifier = v_cand) loop
    v_n := v_n + 1;
    v_cand := v_base || v_n;
  end loop;
  return v_cand;
end $$;

-- ── 5 bis. Une tâche de room n'est pas annoncée aux collaborateurs ──────────
-- WORK_ITEM_CREATED (0268) prévient les agents qui réagissent aux nouveaux
-- items. Une tâche pilotée a déjà son agent, que la room lance : la lui
-- annoncer en plus ferait travailler deux agents sur la même tâche.
create or replace function public.trg_founderos_work_item_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_project uuid;
  v_ident   text;
begin
  begin
    if new.is_draft or new.run_status is not null then return new; end if;
    select p.project_id, p.identifier into v_project, v_ident
    from public.pj_projects p where p.id = new.pj_project_id;
    perform public.enqueue_founderos_event(
      new.workspace_id, v_project, 'WORK_ITEM_CREATED', new.id::text,
      jsonb_build_object(
        'issue_id', new.id,
        'reference', coalesce(v_ident, 'ITEM') || '-' || new.sequence_id,
        'titre', new.name,
        'description', left(coalesce(new.description_text, ''), 2000),
        'priorite', new.priority
      )
    );
  exception when others then null;
  end;
  return new;
end;
$$;

-- ── 6. Les messages de room pointent vers le suivi ──────────────────────────

do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.service_room_messages'::regclass and contype = 'f'
      and confrelid in ('public.service_room_missions'::regclass, 'public.service_room_tasks'::regclass)
  loop
    execute format('alter table public.service_room_messages drop constraint %I', c.conname);
  end loop;
end $$;

-- ── 7. La reprise des missions de room existantes ───────────────────────────

create or replace function public.room_missions_copy_to_tracker()
returns integer language plpgsql security definer set search_path = public as $$
declare
  m record;
  ms record;
  t record;
  v_dep uuid;
  v_count int := 0;
begin
  for m in select * from public.service_room_missions sm
           where not exists (select 1 from public.pj_projects p where p.id = sm.id)
           order by sm.created_at loop
    insert into public.pj_projects (
      id, workspace_id, project_id, dashboard_id, name, identifier, description, brief,
      planning_status, planning_summary, planning_lead_agent_id,
      room_id, execution_status, progress, started_at, completed_at, start_date,
      created_by, created_at, updated_at
    ) values (
      m.id, m.workspace_id, m.project_id, m.dashboard_id, left(m.title, 255),
      public.pj_identifier_for(m.project_id, m.title), m.objective, m.objective,
      'executing', m.plan_rationale, m.orchestrator_agent_id,
      m.room_id, m.status, m.progress, m.started_at, m.completed_at, coalesce(m.started_at, m.created_at)::date,
      m.created_by, m.created_at, m.updated_at
    );

    for ms in select * from public.service_room_milestones where mission_id = m.id order by position loop
      insert into public.pj_modules (id, pj_project_id, workspace_id, name, description, status,
                                     start_date, target_date, sort_order, progress, created_at, updated_at)
      values (ms.id, m.id, m.workspace_id, left(ms.title, 255), coalesce(ms.description, ''),
              case ms.status when 'active' then 'in-progress' when 'done' then 'completed' when 'blocked' then 'paused' else 'planned' end,
              ms.starts_at::date, ms.ends_at::date, ms.position, ms.progress, ms.created_at, ms.updated_at);
    end loop;

    for t in select * from public.service_room_tasks where mission_id = m.id order by position loop
      insert into public.pj_issues (
        id, pj_project_id, workspace_id, name, description_text, description_html, agent_brief, priority,
        sort_order, start_date, target_date, run_status, run_id, run_message_id, result_summary,
        run_started_at, run_finished_at, created_at, updated_at
      ) values (
        t.id, m.id, m.workspace_id, left(t.title, 255), '', '', t.description, 'none',
        t.position, t.starts_at::date, t.ends_at::date, t.status, t.run_id, t.message_id, t.result_summary,
        t.started_at, t.finished_at, t.created_at, t.updated_at
      );
      if t.agent_id is not null then
        insert into public.pj_issue_agents (issue_id, agent_id, workspace_id) values (t.id, t.agent_id, m.workspace_id)
        on conflict do nothing;
        insert into public.pj_project_agents (pj_project_id, agent_id, workspace_id, role) values (m.id, t.agent_id, m.workspace_id, 'contributor')
        on conflict do nothing;
      end if;
      if t.milestone_id is not null and exists (select 1 from public.pj_modules where id = t.milestone_id) then
        insert into public.pj_module_issues (module_id, issue_id, workspace_id) values (t.milestone_id, t.id, m.workspace_id);
      end if;
    end loop;

    -- Les dépendances, une fois toutes les tâches de la mission créées.
    for t in select id, depends_on from public.service_room_tasks where mission_id = m.id loop
      foreach v_dep in array coalesce(t.depends_on, '{}'::uuid[]) loop
        if exists (select 1 from public.pj_issues where id = v_dep) then
          insert into public.pj_issue_relations (issue_id, related_id, workspace_id, relation_type)
          values (t.id, v_dep, m.workspace_id, 'blocked_by');
        end if;
      end loop;
    end loop;

    insert into public.pj_mission_events (id, pj_project_id, pj_issue_id, agent_id, kind, message, payload, created_at)
    select e.id, m.id, case when exists (select 1 from public.pj_issues i where i.id = e.task_id) then e.task_id end,
           e.agent_id, e.kind, e.message, e.payload, e.created_at
    from public.service_room_mission_events e where e.mission_id = m.id
    on conflict (id) do nothing;

    -- Le rollup ne recalcule pas l'historique : la mission garde son état.
    update public.pj_projects set execution_status = m.status, progress = m.progress,
      completed_at = m.completed_at, updated_at = m.updated_at where id = m.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function public.room_missions_copy_to_tracker() from public;
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.room_missions_copy_to_tracker() from %I', r);
    end if;
  end loop;
end $$;

-- L'historique repris n'est pas un évènement nouveau : ni annonce aux
-- collaborateurs (WORK_ITEM_CREATED), ni webhook.
alter table public.pj_issues disable trigger founderos_work_item_created;
alter table public.pj_issues disable trigger trg_pj_issues_webhook;
select public.room_missions_copy_to_tracker();
alter table public.pj_issues enable trigger founderos_work_item_created;
alter table public.pj_issues enable trigger trg_pj_issues_webhook;

-- Les références des messages qui ne mènent à rien (mission supprimée) tombent.
update public.service_room_messages msg set mission_id = null
where mission_id is not null and not exists (select 1 from public.pj_projects p where p.id = msg.mission_id);
update public.service_room_messages msg set task_id = null
where task_id is not null and not exists (select 1 from public.pj_issues i where i.id = msg.task_id);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'service_room_messages_mission_fk') then
    alter table public.service_room_messages
      add constraint service_room_messages_mission_fk foreign key (mission_id) references public.pj_projects(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_room_messages_task_fk') then
    alter table public.service_room_messages
      add constraint service_room_messages_task_fk foreign key (task_id) references public.pj_issues(id) on delete set null;
  end if;
end $$;

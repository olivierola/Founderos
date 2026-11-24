-- 0323_agent_teams_compat.sql
-- La version finale des écritures d'équipes (0322), pour les bases qui ont
-- reçu une version intermédiaire de 0322 pendant son écriture (backend local
-- redémarré entre deux versions, le 24/11/2026) : celle-ci posait une clé
-- étrangère de team_machines vers agent_teams, fausse (une machine donnée à un
-- seul agent y porte team_id = 'agent-<id>'), et ignorait l'ancien code qui
-- écrit settings.teams. Idempotente : sur une base neuve, elle réapplique les
-- mêmes définitions.

alter table public.team_machines drop constraint if exists team_machines_team_fk;

-- ── Les écritures ──────────────────────────────────────────────────────────

-- Remplace les équipes d'un espace dans les tables (sans droits ni
-- projection : agent_teams_save et les déclencheurs s'en chargent).
create or replace function public.agent_teams_apply(p_dashboard uuid, p_workspace uuid, p_teams jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  t record;
  v_id text;
  v_ids text[] := '{}';
  v_lead uuid;
begin
  perform set_config('agent_teams.bulk', '1', true);

  for t in select value as team, ordinality - 1 as pos from jsonb_array_elements(coalesce(p_teams, '[]'::jsonb)) with ordinality loop
    v_id := coalesce(nullif(btrim(t.team ->> 'id'), ''), gen_random_uuid()::text);
    v_ids := v_ids || v_id;
    v_lead := null;
    if (t.team ->> 'lead_id') ~* '^[0-9a-f-]{36}$' then
      select id into v_lead from public.internal_agents where id = (t.team ->> 'lead_id')::uuid and workspace_id = p_workspace;
    end if;
    insert into public.agent_teams (id, workspace_id, service_dashboard_id, name, color, lead_agent_id, focus, extra, position)
    values (
      v_id, p_workspace, p_dashboard, left(coalesce(nullif(btrim(t.team ->> 'name'), ''), 'Équipe'), 120),
      nullif(t.team ->> 'color', ''), v_lead, left(coalesce(t.team ->> 'focus', ''), 400),
      t.team - array['id', 'name', 'color', 'lead_id', 'focus', 'agent_ids', 'created_at'], t.pos
    )
    on conflict (id) do update set
      name = excluded.name, color = excluded.color, lead_agent_id = excluded.lead_agent_id, focus = excluded.focus,
      extra = excluded.extra, position = excluded.position, updated_at = now()
    where public.agent_teams.service_dashboard_id = excluded.service_dashboard_id;
  end loop;

  delete from public.agent_teams where service_dashboard_id = p_dashboard and not (id = any (v_ids));
  -- Seulement les équipes de CET espace : un identifiant venu d'ailleurs ne touche pas l'autre espace.
  delete from public.agent_team_members where team_id in (select id from public.agent_teams where service_dashboard_id = p_dashboard);

  -- Les membres, dans l'ordre ; un agent déjà ailleurs y est retiré (une seule équipe).
  insert into public.agent_team_members (team_id, agent_id, position)
  select x.team_id, a.id, x.pos
  from (
    select coalesce(nullif(btrim(tm.value ->> 'id'), ''), '') as team_id, m.value as agent, m.ordinality - 1 as pos, tm.ordinality as tpos
    from jsonb_array_elements(coalesce(p_teams, '[]'::jsonb)) with ordinality tm
    cross join lateral jsonb_array_elements_text(coalesce(tm.value -> 'agent_ids', '[]'::jsonb)) with ordinality m
  ) x
  join public.internal_agents a on x.agent ~* '^[0-9a-f-]{36}$' and a.id = x.agent::uuid and a.workspace_id = p_workspace
  where exists (select 1 from public.agent_teams ex where ex.id = x.team_id and ex.service_dashboard_id = p_dashboard)
  order by x.tpos, x.pos
  on conflict (agent_id) do update set team_id = excluded.team_id, position = excluded.position;

  perform set_config('agent_teams.bulk', '0', true);
end $$;

revoke all on function public.agent_teams_apply(uuid, uuid, jsonb) from public;

-- La seule écriture pour l'application : remplacer les équipes d'un espace.
create or replace function public.agent_teams_save(p_dashboard uuid, p_teams jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d record;
begin
  select id, workspace_id into d from public.service_dashboards where id = p_dashboard;
  if d.id is null then
    raise exception 'agent_teams_save : espace introuvable' using errcode = 'no_data_found';
  end if;
  -- Sans utilisateur, c'est le serveur ; sinon, le rôle de l'organisation.
  if auth.uid() is not null and coalesce(public.workspace_role(d.workspace_id), '') not in ('owner', 'admin', 'member') then
    raise exception 'agent_teams_save : droits insuffisants sur cet espace' using errcode = 'insufficient_privilege';
  end if;
  perform public.agent_teams_apply(d.id, d.workspace_id, p_teams);
  -- La projection : le déclencheur la recalcule (les équipes n'ont pas changé dans settings).
  update public.service_dashboards set updated_at = now() where id = d.id;
  return public.agent_teams_json(d.id);
end $$;

-- Une écriture d'un espace : si elle CHANGE settings.teams, c'est une écriture
-- des équipes (ancien code) ; dans tous les cas, settings.teams repart de la
-- projection et ne peut plus diverger des tables.
create or replace function public.service_dashboards_teams_projection()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('agent_teams.bulk', true) is distinct from '1'
     and jsonb_typeof(new.settings -> 'teams') = 'array'
     and (new.settings -> 'teams') is distinct from (old.settings -> 'teams') then
    perform public.agent_teams_apply(new.id, new.workspace_id, new.settings -> 'teams');
  end if;
  new.settings := jsonb_set(coalesce(new.settings, '{}'::jsonb), '{teams}', public.agent_teams_json(new.id));
  return new;
end $$;

drop trigger if exists trg_service_dashboards_teams on public.service_dashboards;
create trigger trg_service_dashboards_teams
  before update on public.service_dashboards
  for each row execute function public.service_dashboards_teams_projection();

-- Un espace créé avec ses équipes (gabarit, duplication, ancien code) : elles
-- entrent dans les tables.
create or replace function public.service_dashboards_teams_on_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(new.settings -> 'teams') = 'array' and jsonb_array_length(new.settings -> 'teams') > 0 then
    perform public.agent_teams_apply(new.id, new.workspace_id, new.settings -> 'teams');
    update public.service_dashboards set updated_at = updated_at where id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists trg_service_dashboards_teams_insert on public.service_dashboards;
create trigger trg_service_dashboards_teams_insert
  after insert on public.service_dashboards
  for each row execute function public.service_dashboards_teams_on_insert();

comment on function public.agent_teams_save(uuid, jsonb) is
  'Remplace les équipes d''un espace (format de settings.teams) : seule écriture des équipes (0322). Rend la projection.';
revoke all on function public.agent_teams_save(uuid, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.agent_teams_save(uuid, jsonb) to authenticated;
  end if;
end $$;

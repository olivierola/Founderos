-- 0322_agent_teams.sql
-- Les équipes d'agents, une vraie table.
--
-- Jusqu'ici une équipe était un élément du tableau service_dashboards.settings.teams
-- (jsonb). Conséquences :
--   - deux personnes qui modifiaient les réglages du même espace en même temps
--     effaçaient les équipes l'une de l'autre ;
--   - un agent supprimé restait dans agent_ids ; team_machines.team_id ne
--     référençait rien ;
--   - aucune règle d'accès ne pouvait porter sur une équipe.
--
-- Désormais :
--   - agent_teams et agent_team_members sont la source, avec leurs clés ;
--     un agent est dans une seule équipe (index unique) ;
--   - agent_teams_save(dashboard, teams) est la seule écriture : atomique,
--     soumise au rôle dans l'organisation ;
--   - settings.teams reste, en PROJECTION recalculée par la base à chaque
--     écriture : la vingtaine de lecteurs existants n'a pas à changer ;
--   - compatibilité : une écriture qui CHANGE settings.teams (ancien code,
--     création d'un espace avec ses équipes) est appliquée aux tables ; une
--     écriture qui ne touche pas aux équipes reçoit la projection.

create table if not exists public.agent_teams (
  -- Texte : les identifiants des équipes existantes (settings.teams,
  -- team_machines.team_id) sont gardés tels quels.
  id                    text primary key,
  workspace_id          uuid not null references public.workspaces(id) on delete cascade,
  service_dashboard_id  uuid not null references public.service_dashboards(id) on delete cascade,
  name                  text not null,
  color                 text,
  lead_agent_id         uuid references public.internal_agents(id) on delete set null,
  focus                 text not null default '',
  -- Le reste de la fiche (emoji, template_key, links, playbook, estimations,
  -- blueprint_id) : rendu tel quel dans la projection.
  extra                 jsonb not null default '{}'::jsonb,
  position              integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists agent_teams_dashboard_idx on public.agent_teams (service_dashboard_id, position);

create table if not exists public.agent_team_members (
  team_id   text not null references public.agent_teams(id) on delete cascade,
  agent_id  uuid not null references public.internal_agents(id) on delete cascade,
  position  integer not null default 0,
  primary key (team_id, agent_id)
);
-- Un agent n'est que dans une équipe (c'était la règle de deployTeam).
create unique index if not exists agent_team_members_agent_idx on public.agent_team_members (agent_id);

alter table public.agent_teams enable row level security;
alter table public.agent_team_members enable row level security;
drop policy if exists "agent teams: members read" on public.agent_teams;
create policy "agent teams: members read" on public.agent_teams for select using (public.is_workspace_member(workspace_id));
drop policy if exists "agent team members: members read" on public.agent_team_members;
create policy "agent team members: members read" on public.agent_team_members for select using (
  exists (select 1 from public.agent_teams t where t.id = team_id and public.is_workspace_member(t.workspace_id))
);
-- Aucune écriture directe : agent_teams_save.

-- ── La projection : les équipes d'un espace, au format de settings.teams ────

create or replace function public.agent_teams_json(p_dashboard uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    t.extra || jsonb_build_object(
      'id', t.id, 'name', t.name, 'color', coalesce(t.color, '#8b7bd8'), 'focus', t.focus,
      'lead_id', t.lead_agent_id,
      'agent_ids', coalesce((select jsonb_agg(m.agent_id order by m.position) from public.agent_team_members m where m.team_id = t.id), '[]'::jsonb),
      'created_at', t.created_at)
    order by t.position, t.created_at), '[]'::jsonb)
  from public.agent_teams t where t.service_dashboard_id = p_dashboard;
$$;


-- Une équipe ou un membre qui change hors de agent_teams_save (un agent
-- supprimé, une cascade) rafraîchit la projection de son espace.
create or replace function public.agent_teams_touch()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_dash uuid;
begin
  if current_setting('agent_teams.bulk', true) = '1' then return null; end if;
  if tg_table_name = 'agent_teams' then
    v_dash := coalesce(new.service_dashboard_id, old.service_dashboard_id);
  else
    select service_dashboard_id into v_dash from public.agent_teams where id = coalesce(new.team_id, old.team_id);
  end if;
  if v_dash is not null then
    update public.service_dashboards set updated_at = updated_at where id = v_dash;
  end if;
  return null;
end $$;

drop trigger if exists trg_agent_teams_touch on public.agent_teams;
create trigger trg_agent_teams_touch after insert or update or delete on public.agent_teams
  for each row execute function public.agent_teams_touch();
drop trigger if exists trg_agent_team_members_touch on public.agent_team_members;
create trigger trg_agent_team_members_touch after insert or update or delete on public.agent_team_members
  for each row execute function public.agent_teams_touch();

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
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.agent_teams_save(uuid, jsonb) from anon;
  end if;
end $$;

-- ── La reprise des équipes existantes ───────────────────────────────────────

do $$
declare
  b record;
begin
  for b in
    select id from public.service_dashboards
    where jsonb_typeof(settings -> 'teams') = 'array' and jsonb_array_length(settings -> 'teams') > 0
  loop
    perform public.agent_teams_save(b.id, (select settings -> 'teams' from public.service_dashboards where id = b.id));
  end loop;
end $$;

-- Pas de clé étrangère depuis team_machines : une machine donnée à un seul
-- agent y porte team_id = 'agent-<id>', qui n'est pas une équipe.

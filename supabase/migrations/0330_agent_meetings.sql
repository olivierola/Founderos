-- 0330_agent_meetings.sql
-- Les réunions : un agent rejoint une réunion Teams, Meet ou Zoom (ou la salle
-- d'essai de l'app), écoute, parle, écrit dans le chat, puis en rend compte.
-- Le plan : docs/meeting/01-plan-implementation.md ; le code : backend/src/meeting.
--
-- Écritures : le backend seulement (clé de service), par /meeting/v1. Les
-- personnes qui ont accès à l'agent lisent tout (RLS). Le direct de l'app suit
-- la réunion, ses énoncés et les décisions de l'agent par le realtime.

-- ── 1. L'agent ──────────────────────────────────────────────────────────────
-- meeting_settings (jsonb, lu par backend/src/meeting/settings.ts) :
--   voice_provider   'elevenlabs' | 'deepgram'
--   voice_id         la voix ElevenLabs, ou le modèle Aura de Deepgram
--   language         'fr', 'en'… (transcription et voix)
--   speaking_mode    'observer' | 'on_demand' | 'participant' (défaut de ses réunions)
--   aliases          ['Léa', 'Lea'] : les noms auxquels il répond
--   max_turn_seconds, proactive_per_10min, max_minutes
--   announce         le message d'entrée (vide : message par défaut)
--   prepare          préparer la réunion avant d'entrer (défaut vrai)
--   calendar_ics_url, auto_join ('off' | 'mentioned' | 'all') : l'agenda
alter table public.internal_agents
  add column if not exists meeting_enabled boolean not null default false,
  add column if not exists meeting_settings jsonb not null default '{}'::jsonb;

-- ── 2. Les réunions ─────────────────────────────────────────────────────────
create table if not exists public.agent_meetings (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.internal_agents(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  platform text not null default 'other'
    check (platform in ('teams', 'meet', 'zoom', 'webex', 'web', 'other')),
  meeting_url text,
  title text,
  scheduled_at timestamptz,
  -- L'événement d'agenda d'où vient la réunion (UID iCalendar), pour ne pas la créer deux fois.
  external_event_uid text,
  -- browser : notre bot Chromium ; attendee : un Attendee auto-hébergé ; web : la salle d'essai.
  transport text not null default 'browser' check (transport in ('browser', 'attendee', 'web')),
  transport_ref text,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'joining', 'waiting_room', 'in_call', 'leaving', 'ended', 'failed', 'cancelled')),
  speaking_mode text not null default 'on_demand' check (speaking_mode in ('observer', 'on_demand', 'participant')),
  -- external : des personnes hors de l'organisation sont présentes, l'agent se restreint.
  confidentiality text not null default 'internal' check (confidentiality in ('internal', 'external')),
  -- Le principal : la personne qui a invité l'agent. Ses approbations font foi, pas une voix.
  invited_by uuid references auth.users(id) on delete set null,
  -- Le canal lié : la demande en vient, le compte rendu y retourne.
  channel_id uuid references public.internal_agent_channels(id) on delete set null,
  external_channel_ref text,
  external_thread_ref text,
  -- La conversation interne où l'agent travaille en fond pendant la réunion.
  conversation_id uuid references public.internal_agent_conversations(id) on delete set null,
  muted boolean not null default false,
  brief text,
  live_summary text,
  summary text,
  error text,
  started_at timestamptz,
  ended_at timestamptz,
  -- minutes, secondes transcrites, caractères synthétisés, appels du modèle rapide, coût.
  usage jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_agent_meetings_agent on public.agent_meetings(agent_id, created_at desc);
create index if not exists idx_agent_meetings_due on public.agent_meetings(scheduled_at) where status = 'scheduled';
create unique index if not exists uq_agent_meetings_event
  on public.agent_meetings(agent_id, external_event_uid, scheduled_at) where external_event_uid is not null;

-- ── 3. Les participants ─────────────────────────────────────────────────────
create table if not exists public.agent_meeting_participants (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.agent_meetings(id) on delete cascade,
  external_ref text not null,
  display_name text not null,
  is_host boolean not null default false,
  is_agent boolean not null default false,
  is_internal boolean,
  user_id uuid references auth.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  unique (meeting_id, external_ref)
);

-- ── 4. Ce qui se dit : paroles, chat, consignes privées du propriétaire ─────
create table if not exists public.agent_meeting_utterances (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.agent_meetings(id) on delete cascade,
  kind text not null default 'speech' check (kind in ('speech', 'chat', 'whisper')),
  speaker_name text not null,
  participant_ref text,
  by_agent boolean not null default false,
  text text not null,
  -- L'agent a été coupé : `text` est ce qu'il a eu le temps de dire.
  interrupted boolean not null default false,
  offset_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_meeting_utterances on public.agent_meeting_utterances(meeting_id, created_at);

-- ── 5. Les décisions de l'agent, avec leur raison (régler la politique sur des faits) ─
-- kind : state, spoke, chat_sent, silent, delegated, fact_ready, interrupted,
-- muted, unmuted, whisper, approval, error.
create table if not exists public.agent_meeting_events (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.agent_meetings(id) on delete cascade,
  kind text not null,
  reason text,
  detail jsonb not null default '{}'::jsonb,
  latency_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_meeting_events on public.agent_meeting_events(meeting_id, created_at);

-- ── 6. Le compte rendu : décisions, actions, questions ouvertes ─────────────
create table if not exists public.agent_meeting_outputs (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.agent_meetings(id) on delete cascade,
  kind text not null check (kind in ('decision', 'action', 'question')),
  text text not null,
  owner_name text,
  due_hint text,
  issue_id uuid references public.pj_issues(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'filed', 'dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_meeting_outputs on public.agent_meeting_outputs(meeting_id);

-- ── 7. Lecture : qui a accès à l'agent ──────────────────────────────────────
alter table public.agent_meetings enable row level security;
alter table public.agent_meeting_participants enable row level security;
alter table public.agent_meeting_utterances enable row level security;
alter table public.agent_meeting_events enable row level security;
alter table public.agent_meeting_outputs enable row level security;

drop policy if exists agent_meetings_select on public.agent_meetings;
create policy agent_meetings_select on public.agent_meetings
  for select using (public.has_internal_agent_access(agent_id, auth.uid()));

drop policy if exists agent_meeting_participants_select on public.agent_meeting_participants;
create policy agent_meeting_participants_select on public.agent_meeting_participants
  for select using (exists (
    select 1 from public.agent_meetings m
     where m.id = meeting_id and public.has_internal_agent_access(m.agent_id, auth.uid())));

drop policy if exists agent_meeting_utterances_select on public.agent_meeting_utterances;
create policy agent_meeting_utterances_select on public.agent_meeting_utterances
  for select using (exists (
    select 1 from public.agent_meetings m
     where m.id = meeting_id and public.has_internal_agent_access(m.agent_id, auth.uid())));

drop policy if exists agent_meeting_events_select on public.agent_meeting_events;
create policy agent_meeting_events_select on public.agent_meeting_events
  for select using (exists (
    select 1 from public.agent_meetings m
     where m.id = meeting_id and public.has_internal_agent_access(m.agent_id, auth.uid())));

drop policy if exists agent_meeting_outputs_select on public.agent_meeting_outputs;
create policy agent_meeting_outputs_select on public.agent_meeting_outputs
  for select using (exists (
    select 1 from public.agent_meetings m
     where m.id = meeting_id and public.has_internal_agent_access(m.agent_id, auth.uid())));

-- ── 8. Le direct ────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.agent_meetings;
    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.agent_meeting_participants;
    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.agent_meeting_utterances;
    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.agent_meeting_events;
    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.agent_meeting_outputs;
    exception when duplicate_object then null; end;
  end if;
end $$;

-- ── 9. Les canaux en collègue ───────────────────────────────────────────────
-- ambient : l'agent lit tout le fil et ne répond que quand c'est utile, même
-- sans mention, dans la limite d'un budget (backend/src/meeting/ambient.ts).
alter table public.internal_agent_channels
  drop constraint if exists internal_agent_channels_trigger_check;
alter table public.internal_agent_channels
  add constraint internal_agent_channels_trigger_check check (trigger in ('mention', 'all', 'ambient'));

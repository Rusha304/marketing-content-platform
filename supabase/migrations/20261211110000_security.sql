-- The security log, refusals that survive their own transaction, and the
-- quarantine for source text that tries to instruct the AI.

-------------------------------------------------------------------------------
-- The log
-------------------------------------------------------------------------------

create table public.security_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- No foreign key, like the audit log: the entry outlives the account.
  actor_id uuid,
  kind public.security_event_kind not null,
  severity public.security_severity not null,
  action text not null check (char_length(action) between 1 and 100),
  reason text not null check (char_length(reason) between 1 and 200),
  entity_type text check (entity_type is null or char_length(entity_type) <= 50),
  entity_id uuid,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 4096),
  count int not null default 1 check (count >= 1),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  -- The same refusal repeated within a minute is one row with a count, so a
  -- script hammering an action cannot flood the log.
  minute timestamptz not null default date_trunc('minute', now()),
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  unique nulls not distinct (workspace_id, actor_id, kind, action, entity_id, minute)
);

create index security_events_workspace_idx on public.security_events (workspace_id, last_seen desc);

alter table public.security_events enable row level security;

create policy security_events_select on public.security_events
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));

revoke insert, update, delete, truncate on public.security_events from anon, authenticated;
grant select on public.security_events to authenticated;

-- Owners hear about high-severity events in the app.
alter table public.notifications add column security_event_id uuid references public.security_events (id) on delete cascade;

/**
 * Records a security event, merging repeats within a minute. High-severity
 * events notify the workspace's owners the first time they are seen.
 */
create function private.log_security_event(
  ws uuid,
  actor uuid,
  what public.security_event_kind,
  level public.security_severity,
  action_name text,
  why text,
  entity_kind text default null,
  entity uuid default null,
  details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_id uuid;
  inserted boolean;
begin
  insert into public.security_events (workspace_id, actor_id, kind, severity, action, reason, entity_type, entity_id, data)
  values (
    ws, actor, what, level, left(action_name, 100), left(why, 200), left(entity_kind, 50), entity,
    case when pg_column_size(coalesce(details, '{}'::jsonb)) <= 4000 then coalesce(details, '{}'::jsonb) else '{}'::jsonb end
  )
  on conflict (workspace_id, actor_id, kind, action, entity_id, minute)
  do update set count = public.security_events.count + 1, last_seen = now()
  returning id, (xmax = 0) into event_id, inserted;

  if inserted and level = 'high' then
    insert into public.notifications (workspace_id, user_id, kind, actor_id, security_event_id)
    select ws, m.user_id, 'security_alert', actor, event_id
    from public.workspace_members m
    where m.workspace_id = ws and m.role = 'owner';
  end if;
  return event_id;
end;
$$;

/**
 * A refusal that is logged even though the caller's action does not happen.
 * Functions return this instead of raising: a raise would roll the log entry
 * back along with everything else.
 */
create function private.deny(
  ws uuid,
  what public.security_event_kind,
  action_name text,
  entity_kind text,
  entity uuid,
  why text,
  details jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.log_security_event(ws, auth.uid(), what, 'medium', action_name, why, entity_kind, entity, details);
  return jsonb_build_object('ok', false, 'denied', why) || coalesce(details, '{}'::jsonb);
end;
$$;

revoke execute on function private.log_security_event(uuid, uuid, public.security_event_kind, public.security_severity, text, text, text, uuid, jsonb) from public;
revoke execute on function private.deny(uuid, public.security_event_kind, text, text, uuid, text, jsonb) from public;

/** For the job runner (blocked files and links, suspected injection). */
create function public.record_security_event(
  ws uuid,
  what public.security_event_kind,
  level public.security_severity,
  action_name text,
  why text,
  entity_kind text default null,
  entity uuid default null,
  details jsonb default '{}'::jsonb
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select private.log_security_event(ws, null, what, level, action_name, why, entity_kind, entity, details);
$$;

revoke execute on function public.record_security_event(uuid, public.security_event_kind, public.security_severity, text, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_security_event(uuid, public.security_event_kind, public.security_severity, text, text, text, uuid, jsonb) to service_role;

create function public.acknowledge_security_event(event uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  ws uuid;
begin
  select e.workspace_id into ws from public.security_events e where e.id = event for update;
  if ws is null or not private.has_role(ws, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.security_events e
  set acknowledged_at = coalesce(e.acknowledged_at, now()), acknowledged_by = coalesce(e.acknowledged_by, uid)
  where e.id = event;
end;
$$;

revoke execute on function public.acknowledge_security_event(uuid) from public, anon;
grant execute on function public.acknowledge_security_event(uuid) to authenticated;

select cron.schedule('security-events-cleanup', '29 3 * * *', $$delete from public.security_events where last_seen < now() - interval '180 days'$$);

-------------------------------------------------------------------------------
-- Quarantine: source text that talks to the AI
-------------------------------------------------------------------------------

alter table public.source_chunks
  add column injection_score real not null default 0 check (injection_score between 0 and 1),
  add column quarantined boolean not null default false;

-- What the checks found in a source: quarantined chunks and their signals,
-- and links that were blocked or need a look. Written by the job runner.
alter table public.sources add column security jsonb not null default '{}'::jsonb
  check (jsonb_typeof(security) = 'object' and pg_column_size(security) <= 16384);

-- Quarantined text is never offered to a model.
create or replace function public.match_campaign_chunks(campaign uuid, query extensions.vector(768), k int)
returns table (id uuid, source_id uuid, ordinal int, page int, content text, distance float8)
language sql
stable
set search_path = ''
as $$
  select c.id, c.source_id, c.ordinal, c.page, c.content, (c.embedding operator(extensions.<=>) query)::float8
  from public.source_chunks c
  where c.source_id in (select cs.source_id from public.campaign_sources cs where cs.campaign_id = campaign)
    and c.embedding is not null
    and not c.quarantined
  order by c.embedding operator(extensions.<=>) query
  limit greatest(1, least(k, 50));
$$;

/**
 * An owner has read the quarantined text and lets it through: the chunks are
 * released and the source's facts are read again.
 */
create function public.release_quarantine(source uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.sources;
  released int;
begin
  select * into row from public.sources s where s.id = source for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.source_chunks c set quarantined = false where c.source_id = source and c.quarantined;
  get diagnostics released = row_count;
  if released = 0 then
    return 0;
  end if;
  update public.sources s
  set security = s.security || jsonb_build_object('released_at', now(), 'released_by', uid)
  where s.id = source;
  if row.role = 'fact_source' then
    perform private.enqueue_job(row.workspace_id, 'ingest_facts', jsonb_build_object('source_id', source, 'after', -1),
      'ingest_facts:' || source::text || ':-1');
  elsif row.role = 'style_reference' then
    perform private.enqueue_job(row.workspace_id, 'ingest_style', jsonb_build_object('source_id', source), 'ingest_style:' || source::text);
  end if;
  perform private.audit(row.workspace_id, uid, 'source.quarantine_released', 'source', source, jsonb_build_object('chunks', released));
  return released;
end;
$$;

revoke execute on function public.release_quarantine(uuid) from public, anon;
grant execute on function public.release_quarantine(uuid) to authenticated;

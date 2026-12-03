-- Repeats merge only when they are the same event: same reason and severity
-- too. Otherwise a serious event could fold into an earlier minor one and
-- never notify anyone.

do $$
declare
  constraint_name text;
begin
  select c.conname into constraint_name
  from pg_constraint c
  where c.conrelid = 'public.security_events'::regclass and c.contype = 'u';
  if constraint_name is not null then
    execute format('alter table public.security_events drop constraint %I', constraint_name);
  end if;
end;
$$;

alter table public.security_events
  add constraint security_events_merge_key unique nulls not distinct (workspace_id, actor_id, kind, severity, action, reason, entity_id, minute);

create or replace function private.log_security_event(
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
  on conflict on constraint security_events_merge_key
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

revoke execute on function private.log_security_event(uuid, uuid, public.security_event_kind, public.security_severity, text, text, text, uuid, jsonb) from public;

-- Owners hear about high-severity security events by email too, when email
-- is set up: a digest, at most every ten minutes per workspace, so someone
-- hammering an action cannot flood anyone's inbox.

-- When the alert job dealt with the event (emailed it, or found email not set up).
alter table public.security_events add column alerted_at timestamptz;

create index security_events_unalerted_idx on public.security_events (workspace_id)
  where severity = 'high' and alerted_at is null;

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
    where m.workspace_id = ws and m.role = 'owner' and m.status = 'active';
    -- One job per workspace: it emails whatever high-severity events are waiting.
    perform private.enqueue_job(ws, 'email_security_alerts', '{}'::jsonb, 'email_security_alerts:' || ws::text);
  end if;
  return event_id;
end;
$$;

/** The addresses of a workspace's active owners, for the alert job only. */
create function public.workspace_owner_emails(ws uuid)
returns table (email text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text
  from public.workspace_members m
  join auth.users u on u.id = m.user_id
  where m.workspace_id = ws and m.role = 'owner' and m.status = 'active' and u.email is not null;
$$;

revoke execute on function public.workspace_owner_emails(uuid) from public, anon, authenticated;
grant execute on function public.workspace_owner_emails(uuid) to service_role;
grant update (alerted_at) on public.security_events to service_role;

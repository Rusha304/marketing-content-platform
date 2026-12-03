-- Access that can be taken away. A member can be suspended, and an owner can
-- end a member's sessions in the workspace; anyone can end their own. Every
-- membership check now also needs a live session: one that was signed out or
-- ended stops working at once, although its access token has not expired.
-- The four RLS helpers go through one gate, so every policy and function that
-- uses them follows.

create type public.member_status as enum ('active', 'suspended');

alter table public.workspace_members
  add column status public.member_status not null default 'active',
  add column suspended_at timestamptz,
  add column suspended_by uuid,
  add column suspended_reason text check (suspended_reason is null or char_length(suspended_reason) <= 500),
  -- Sessions that started before this no longer reach this workspace.
  add column sessions_valid_after timestamptz;

-- Why someone was suspended, by whom, and the session cut-off are for owners
-- (through list_workspace_members); members read the rest.
revoke select on public.workspace_members from authenticated;
grant select (id, workspace_id, user_id, role, status, suspended_at, created_at) on public.workspace_members to authenticated;

-------------------------------------------------------------------------------
-- The gate
-------------------------------------------------------------------------------

/**
 * The caller's session, while it is live. A session that was signed out or
 * ended is gone from auth.sessions, or past not_after, even though its access
 * token is still valid until it expires. No session claim, no session.
 */
create function private.my_session()
returns table (id uuid, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.created_at
  from auth.sessions s
  where s.id = (
      select case when c.claim ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then c.claim::uuid end
      from (select (select auth.jwt()) ->> 'session_id' as claim) c
    )
    and s.user_id = (select auth.uid())
    and (s.not_after is null or s.not_after > now());
$$;

/** The memberships the caller may use now: active, from a live session that started after any cut-off. */
create function private.my_memberships()
returns table (workspace_id uuid, role public.workspace_role)
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id, m.role
  from public.workspace_members m
  cross join private.my_session() s
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and (m.sessions_valid_after is null or s.created_at > m.sessions_valid_after);
$$;

revoke execute on function private.my_session() from public;
revoke execute on function private.my_memberships() from public;

/**
 * For actions that are the caller's own rather than a workspace's (creating a
 * workspace, accepting an invitation): the caller, while their session is
 * live. A signed-out or ended session's token does nothing.
 */
create function private.require_session()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
begin
  if not exists (select 1 from private.my_session()) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return uid;
end;
$$;

revoke execute on function private.require_session() from public;

create or replace function private.my_workspace_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.workspace_id from private.my_memberships() a;
$$;

create or replace function private.my_workspace_ids_with_role(roles public.workspace_role[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.workspace_id from private.my_memberships() a where a.role = any (roles);
$$;

create or replace function private.is_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.my_memberships() a where a.workspace_id = ws);
$$;

create or replace function private.has_role(ws uuid, roles public.workspace_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.my_memberships() a where a.workspace_id = ws and a.role = any (roles));
$$;

-------------------------------------------------------------------------------
-- Suspended members count for nothing
-------------------------------------------------------------------------------

-- "The workspace's only member" means its only active member.
create or replace function private.member_count(ws uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.workspace_members m where m.workspace_id = ws and m.status = 'active';
$$;

create or replace function private.approvers(ws uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.user_id), '{}')
  from public.workspace_members m
  where m.workspace_id = ws and m.role in ('owner', 'reviewer') and m.status = 'active';
$$;

create or replace function private.notify(post public.post_variants, recipients uuid[], what public.notification_kind, actor uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (workspace_id, user_id, kind, post_variant_id, campaign_id, actor_id)
  select post.workspace_id, m.user_id, what, post.id, post.campaign_id, actor
  from public.workspace_members m
  where m.workspace_id = post.workspace_id
    and m.status = 'active'
    and m.user_id = any (recipients)
    and m.user_id is distinct from actor;
$$;

/** Who can approve a post now: active members in an approving role, but not its submitter while someone else can. */
create or replace function private.eligible_approvers(post public.post_variants)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with allowed as (
    select m.user_id
    from public.workspace_members m
    where m.workspace_id = post.workspace_id and m.status = 'active' and m.role = any (private.approving_roles(post))
  )
  select coalesce(array_agg(a.user_id), '{}')
  from allowed a
  where a.user_id is distinct from post.submitted_by
     or not exists (select 1 from allowed other where other.user_id is distinct from post.submitted_by);
$$;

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
  end if;
  return event_id;
end;
$$;

-- Signing in goes to a workspace the person can use, when they have one.
create or replace function public.ensure_workspace(default_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_session();
  ws uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ensure_workspace:' || uid::text, 0));

  select m.workspace_id into ws
  from public.workspace_members m
  where m.user_id = uid
  order by (m.status = 'active') desc, m.created_at
  limit 1;

  if ws is null then
    ws := public.create_workspace(default_name);
  end if;
  return ws;
end;
$$;

-- The caller's own actions need a live session too.
create or replace function public.create_workspace(workspace_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_session();
  ws uuid;
begin
  insert into public.workspaces (name) values (btrim(workspace_name)) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, uid, 'owner');
  perform private.audit(ws, uid, 'workspace.created', 'workspace', ws);
  return ws;
end;
$$;

create or replace function public.get_invitation(invite_token text)
returns table (workspace_name text, email text, role public.workspace_role, expired boolean, accepted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select w.name, i.email, i.role, i.expires_at <= now(), i.accepted_at is not null
  from public.workspace_invitations i
  join public.workspaces w on w.id = i.workspace_id
  where i.token_hash = sha256(convert_to(invite_token, 'UTF8'))
    and exists (select 1 from private.my_session());
$$;

create or replace function public.mark_notifications_read(ws uuid, ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications n set read_at = now()
  where n.user_id = (select auth.uid()) and n.workspace_id = ws and n.read_at is null
    and (ids is null or n.id = any (ids))
    and private.is_member(ws);
$$;

/**
 * Where the home page sends someone who can open no workspace: the first one
 * they belong to, whatever their standing, so they learn why. Their own
 * memberships only.
 */
create function public.first_membership()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id from public.workspace_members m
  where m.user_id = (select auth.uid())
  order by (m.status = 'active') desc, m.created_at
  limit 1;
$$;

revoke execute on function public.first_membership() from public, anon;
grant execute on function public.first_membership() to authenticated;

-------------------------------------------------------------------------------
-- Approving: only an active co-approver makes your own post someone else's
-------------------------------------------------------------------------------

create or replace function public.transition_post(post uuid, to_status public.post_status)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  caller_role public.workspace_role;
  solo boolean;
  roles public.workspace_role[];
  rule_name text;
  self_approval boolean := false;
  snapshot jsonb;
  next_version int;
  version_id uuid;
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select m.role into caller_role from public.workspace_members m where m.workspace_id = row.workspace_id and m.user_id = uid;
  solo := private.member_count(row.workspace_id) = 1;

  if to_status = 'in_review' then
    if row.status not in ('draft', 'changes_requested') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'editor') then
      return private.deny(row.workspace_id, 'permission_denied', 'submit', 'post_variant', post, 'role_cannot_submit');
    end if;
    if row.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if row.checked_at is null then
      raise exception 'not_checked' using errcode = '22023';
    end if;
    update public.post_variants p
    set status = 'in_review', submitted_by = uid, submitted_at = now(), updated_at = now()
    where p.id = post
    returning * into row;
    -- Only the people who may approve it hear about it.
    perform private.notify(row, private.eligible_approvers(row), 'review_requested', uid);
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'changes_requested' then
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'reviewer') then
      return private.deny(row.workspace_id, 'permission_denied', 'request_changes', 'post_variant', post, 'role_cannot_review');
    end if;
    update public.post_variants p set status = 'changes_requested', reviewer_id = uid, updated_at = now() where p.id = post;
    perform private.notify(row, array[row.submitted_by], 'changes_requested', uid);
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'draft' then
    -- Taking a submission back.
    if row.status <> 'in_review' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if caller_role not in ('owner', 'editor') then
      return private.deny(row.workspace_id, 'permission_denied', 'take_back', 'post_variant', post, 'role_cannot_submit');
    end if;
    update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
    return jsonb_build_object('ok', true);
  end if;

  if to_status = 'approved' then
    if solo then
      -- The workspace's only active member approves their own post, from any stage of review.
      if caller_role <> 'owner' then
        return private.refuse_step(row, 'permission_denied', 'approve', 'role_cannot_approve');
      end if;
      if row.status not in ('draft', 'in_review', 'changes_requested') then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
    else
      if row.status <> 'in_review' then
        raise exception 'invalid_transition' using errcode = '22023';
      end if;
      roles := private.approving_roles(row);
      if caller_role is null or not (caller_role = any (roles)) then
        if caller_role = 'reviewer' then
          -- A reviewer could approve this but for a rule.
          select r.name into rule_name from private.rules_for(row) r where not ('reviewer' = any (r.approver_roles)) limit 1;
          return private.refuse_step(row, 'approval_rule_denied', 'approve', 'rule_requires_owner', rule_name);
        end if;
        return private.refuse_step(row, 'permission_denied', 'approve', 'role_cannot_approve');
      end if;
      if row.submitted_by = uid then
        -- While another active member may approve it, they must. Otherwise the owner may, and it is recorded.
        if not (uid = any (private.eligible_approvers(row))) then
          return private.refuse_step(row, 'permission_denied', 'approve', 'own_post');
        end if;
        self_approval := true;
      end if;
    end if;
    if row.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if row.checked_at is null then
      raise exception 'not_checked' using errcode = '22023';
    end if;
    if exists (select 1 from public.flags f where f.post_variant_id = post and f.status = 'open') then
      raise exception 'open_flags' using errcode = '22023';
    end if;

    snapshot := private.post_snapshot(row);
    select coalesce(max(v.version), 0) + 1 into next_version from public.post_versions v where v.post_variant_id = post;
    insert into public.post_versions (workspace_id, post_variant_id, version, snapshot, content_hash, created_by)
    values (row.workspace_id, post, next_version, snapshot,
      encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), uid)
    returning id into version_id;
    update public.post_variants p
    set status = 'approved', approved_version_id = version_id, approved_by = uid, approved_at = now(),
        reviewer_id = uid, updated_at = now()
    where p.id = post;
    perform private.audit(row.workspace_id, uid, case when self_approval then 'post.self_approved' else 'post.approved' end,
      'post_variant', post, jsonb_build_object('version', next_version, 'version_id', version_id));
    perform private.notify(row, array[row.submitted_by], 'approved', uid);
    return jsonb_build_object('ok', true, 'version_id', version_id);
  end if;

  raise exception 'invalid_transition' using errcode = '22023';
end;
$$;

-------------------------------------------------------------------------------
-- Managing members: refusals are logged and returned
-------------------------------------------------------------------------------

drop function public.list_workspace_members(uuid);

/** Members with their standing. Why someone was suspended is for owners only. */
create function public.list_workspace_members(ws uuid)
returns table (
  id uuid,
  user_id uuid,
  email text,
  role public.workspace_role,
  status public.member_status,
  suspended_at timestamptz,
  suspended_reason text,
  last_sign_in_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  owner boolean;
begin
  perform private.current_user_id();
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  owner := private.has_role(ws, array['owner']::public.workspace_role[]);
  return query
    select m.id, m.user_id, u.email::text, m.role, m.status, m.suspended_at,
      case when owner then m.suspended_reason end,
      case when owner then u.last_sign_in_at end,
      m.created_at
    from public.workspace_members m
    join auth.users u on u.id = m.user_id
    where m.workspace_id = ws
    order by m.created_at;
end;
$$;

revoke execute on function public.list_workspace_members(uuid) from public, anon;
grant execute on function public.list_workspace_members(uuid) to authenticated;

/** What a member leaves behind: their posts scheduled to go out, and the accounts they connected. Owners only. */
create function public.member_footprint(member uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  row public.workspace_members;
begin
  select * into row from public.workspace_members m where m.id = member;
  if row.id is null or not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'scheduled', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'channel', p.channel, 'language', p.language, 'scheduled_at', s.scheduled_at,
        'status', s.status, 'campaign', c.name) order by s.scheduled_at)
      from public.scheduled_posts s
      join public.post_variants p on p.id = s.post_variant_id
      join public.campaigns c on c.id = p.campaign_id
      where s.workspace_id = row.workspace_id and s.created_by = row.user_id and s.status in ('scheduled', 'failed', 'needs_attention')
    ), '[]'::jsonb),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'provider', a.provider, 'name', a.display_name,
        -- Disconnecting cancels everything waiting on the account, whoever scheduled it.
        'waiting', (select count(*) from public.scheduled_posts s where s.social_account_id = a.id and s.status in ('scheduled', 'failed', 'needs_attention'))
      ) order by a.created_at)
      from public.social_accounts a
      where a.workspace_id = row.workspace_id and a.connected_by = row.user_id and a.status <> 'disconnected'
    ), '[]'::jsonb),
    'invitations', (
      select count(*) from public.workspace_invitations i
      where i.workspace_id = row.workspace_id and i.invited_by = row.user_id and i.accepted_at is null and i.expires_at > now()
    )
  );
end;
$$;

revoke execute on function public.member_footprint(uuid) from public, anon;
grant execute on function public.member_footprint(uuid) to authenticated;

/**
 * Winds down what a member leaves behind, as the owner chose: their scheduled
 * posts cancelled, the accounts they connected disconnected (which cancels
 * everything waiting on them). A post already publishing finishes; an account
 * with one is left connected and reported. Their pending invitations are
 * always withdrawn, so nobody they invited can let them back in.
 */
create function private.wind_down(target public.workspace_members, scheduled text, accounts text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  cancelled int := 0;
  cancelled_on_accounts int := 0;
  disconnected int := 0;
  waiting int;
  withdrawn int;
  busy jsonb := '[]'::jsonb;
begin
  delete from public.workspace_invitations i
  where i.workspace_id = target.workspace_id and i.invited_by = target.user_id and i.accepted_at is null;
  get diagnostics withdrawn = row_count;
  if scheduled = 'cancel' then
    for item in
      select s.id from public.scheduled_posts s
      where s.workspace_id = target.workspace_id and s.created_by = target.user_id and s.status in ('scheduled', 'failed', 'needs_attention')
    loop
      begin
        perform public.cancel_scheduled_post(item.id);
        cancelled := cancelled + 1;
      exception when sqlstate '22023' then
        -- not_cancellable: it started going out meanwhile, and finishes.
        null;
      end;
    end loop;
  end if;
  if accounts = 'disconnect' then
    for item in
      select a.id, a.display_name from public.social_accounts a
      where a.workspace_id = target.workspace_id and a.connected_by = target.user_id and a.status <> 'disconnected'
    loop
      begin
        select count(*) into waiting from public.scheduled_posts s
        where s.social_account_id = item.id and s.status in ('scheduled', 'failed', 'needs_attention');
        perform public.disconnect_social_account(item.id);
        disconnected := disconnected + 1;
        cancelled_on_accounts := cancelled_on_accounts + waiting;
      exception when sqlstate '22023' then
        -- account_busy: a post on it is going out now.
        busy := busy || jsonb_build_array(item.display_name);
      end;
    end loop;
  end if;
  return jsonb_build_object('cancelled', cancelled, 'cancelled_on_accounts', cancelled_on_accounts, 'disconnected', disconnected,
    'busy_accounts', busy, 'invitations_withdrawn', withdrawn);
end;
$$;

revoke execute on function private.wind_down(public.workspace_members, text, text) from public;

/** The member an action is about, for someone in the same workspace; anyone else is refused outright. */
create function private.member_row(member uuid)
returns public.workspace_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.workspace_members;
begin
  select * into row from public.workspace_members m where m.id = member;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return row;
end;
$$;

revoke execute on function private.member_row(uuid) from public;

/**
 * Suspends a member: they keep their place but reach nothing in the
 * workspace, from the next request, until an owner reinstates them. Their
 * sessions here end, so reinstating means signing in again.
 */
create function public.suspend_member(member uuid, reason text, scheduled text, accounts text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.workspace_members := private.member_row(member);
  outcome jsonb;
begin
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'suspend_member', 'member', member, 'not_owner');
  end if;
  if scheduled is null or scheduled not in ('keep', 'cancel') or accounts is null or accounts not in ('keep', 'disconnect')
     or char_length(coalesce(reason, '')) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Serialises owner changes, as role changes do.
  perform 1 from public.workspaces w where w.id = row.workspace_id for update;
  -- An owner demoted while waiting for the lock is an owner no longer.
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'manage_members', 'member', member, 'not_owner');
  end if;
  select * into row from public.workspace_members m where m.id = member for update;
  if row.user_id = uid then
    raise exception 'own_membership' using errcode = '22023';
  end if;
  if row.status = 'suspended' then
    -- Suspended already (by another owner, say): this owner's choices about what they left still apply.
    outcome := private.wind_down(row, scheduled, accounts);
    return jsonb_build_object('ok', true, 'already', true) || outcome;
  end if;
  update public.workspace_members m
  set status = 'suspended', suspended_at = now(), suspended_by = uid,
      suspended_reason = nullif(btrim(coalesce(reason, '')), ''), sessions_valid_after = now()
  where m.id = member;
  outcome := private.wind_down(row, scheduled, accounts);
  perform private.audit(row.workspace_id, uid, 'member.suspended', 'member', member,
    jsonb_build_object('user_id', row.user_id, 'role', row.role, 'reason', nullif(btrim(coalesce(reason, '')), '')) || outcome);
  return jsonb_build_object('ok', true) || outcome;
end;
$$;

create function public.reinstate_member(member uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.workspace_members := private.member_row(member);
begin
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'reinstate_member', 'member', member, 'not_owner');
  end if;
  if row.user_id = uid then
    raise exception 'own_membership' using errcode = '22023';
  end if;
  perform 1 from public.workspaces w where w.id = row.workspace_id for update;
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'manage_members', 'member', member, 'not_owner');
  end if;
  -- Back in, but only through a sign-in made from now on: sessions opened while suspended stay shut.
  update public.workspace_members m
  set status = 'active', suspended_at = null, suspended_by = null, suspended_reason = null, sessions_valid_after = now()
  where m.id = member and m.status = 'suspended';
  if found then
    perform private.audit(row.workspace_id, uid, 'member.reinstated', 'member', member, jsonb_build_object('user_id', row.user_id));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

/** Ends a member's sessions in this workspace: they sign in again to come back. */
create function public.end_member_sessions(member uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.workspace_members := private.member_row(member);
begin
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'end_member_sessions', 'member', member, 'not_owner');
  end if;
  if row.user_id = uid then
    raise exception 'own_membership' using errcode = '22023';
  end if;
  perform 1 from public.workspaces w where w.id = row.workspace_id for update;
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'manage_members', 'member', member, 'not_owner');
  end if;
  update public.workspace_members m set sessions_valid_after = now() where m.id = member;
  perform private.audit(row.workspace_id, uid, 'member.sessions_ended', 'member', member, jsonb_build_object('user_id', row.user_id));
  return jsonb_build_object('ok', true);
end;
$$;

drop function public.change_member_role(uuid, public.workspace_role);

create function public.change_member_role(member uuid, new_role public.workspace_role)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.workspace_members := private.member_row(member);
begin
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'change_member_role', 'member', member, 'not_owner');
  end if;
  -- Serialises concurrent owner changes so two owners cannot demote each other.
  perform 1 from public.workspaces w where w.id = row.workspace_id for update;
  -- An owner demoted while waiting for the lock is an owner no longer.
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'manage_members', 'member', member, 'not_owner');
  end if;
  select * into row from public.workspace_members m where m.id = member;
  if row.role = new_role then
    return jsonb_build_object('ok', true);
  end if;
  -- Someone active must stay an owner; a suspended owner does not count.
  if row.role = 'owner' and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = row.workspace_id and m.role = 'owner' and m.status = 'active' and m.id <> member
  ) then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;
  update public.workspace_members m set role = new_role where m.id = member;
  -- An owner no more: their pending invitations go, since only an active owner's invitations work.
  if row.role = 'owner' then
    delete from public.workspace_invitations i
    where i.workspace_id = row.workspace_id and i.invited_by = row.user_id and i.accepted_at is null;
  end if;
  perform private.audit(row.workspace_id, uid, 'member.role_changed', 'member', member,
    jsonb_build_object('from', row.role, 'to', new_role));
  return jsonb_build_object('ok', true);
end;
$$;

drop function public.remove_member(uuid);

/** Removes a member, winding down what they leave behind as the owner chose. */
create function public.remove_member(member uuid, scheduled text, accounts text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.workspace_members := private.member_row(member);
  outcome jsonb;
begin
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'remove_member', 'member', member, 'not_owner');
  end if;
  if scheduled is null or scheduled not in ('keep', 'cancel') or accounts is null or accounts not in ('keep', 'disconnect') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform 1 from public.workspaces w where w.id = row.workspace_id for update;
  -- An owner demoted while waiting for the lock is an owner no longer.
  if not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    return private.deny(row.workspace_id, 'permission_denied', 'manage_members', 'member', member, 'not_owner');
  end if;
  select * into row from public.workspace_members m where m.id = member for update;
  if row.role = 'owner' and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = row.workspace_id and m.role = 'owner' and m.status = 'active' and m.id <> member
  ) then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;
  outcome := private.wind_down(row, scheduled, accounts);
  delete from public.workspace_members m where m.id = member;
  perform private.audit(row.workspace_id, uid, 'member.removed', 'member', member,
    jsonb_build_object('user_id', row.user_id, 'role', row.role) || outcome);
  return jsonb_build_object('ok', true) || outcome;
end;
$$;

revoke execute on function public.suspend_member(uuid, text, text, text) from public, anon;
grant execute on function public.suspend_member(uuid, text, text, text) to authenticated;
revoke execute on function public.reinstate_member(uuid) from public, anon;
grant execute on function public.reinstate_member(uuid) to authenticated;
revoke execute on function public.end_member_sessions(uuid) from public, anon;
grant execute on function public.end_member_sessions(uuid) to authenticated;
revoke execute on function public.change_member_role(uuid, public.workspace_role) from public, anon;
grant execute on function public.change_member_role(uuid, public.workspace_role) to authenticated;
revoke execute on function public.remove_member(uuid, text, text) from public, anon;
grant execute on function public.remove_member(uuid, text, text) to authenticated;

/** An invitation works only while whoever sent it is still an active owner. */
create or replace function public.accept_invitation(invite_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_session();
  account_email text;
  invitation public.workspace_invitations;
begin
  select lower(u.email) into account_email
  from auth.users u
  where u.id = uid and u.email_confirmed_at is not null;

  update public.workspace_invitations i
  set accepted_at = now(), accepted_by = uid
  where i.token_hash = sha256(convert_to(invite_token, 'UTF8'))
    and i.accepted_at is null
    and i.expires_at > now()
    and i.email = account_email
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id = i.workspace_id and m.user_id = i.invited_by and m.role = 'owner' and m.status = 'active'
    )
  returning * into invitation;

  if invitation.id is null then
    raise exception 'invalid_invitation' using errcode = 'P0002';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (invitation.workspace_id, uid, invitation.role)
  on conflict (workspace_id, user_id) do nothing;

  perform private.audit(invitation.workspace_id, uid, 'member.joined', 'invitation', invitation.id,
    jsonb_build_object('role', invitation.role));

  return invitation.workspace_id;
end;
$$;

-------------------------------------------------------------------------------
-- What the app shows a person who cannot get in, and their own sessions
-------------------------------------------------------------------------------

/**
 * Whether the caller can use a workspace now, and if not, why. A refusal
 * other than "not a member" is logged, since it means access was taken away,
 * unless the call is quiet: the page that explains a refusal asks again and
 * must not count the attempt twice.
 */
create function public.my_access(ws uuid, quiet boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  row public.workspace_members;
  session record;
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  select * into row from public.workspace_members m where m.workspace_id = ws and m.user_id = uid;
  if row.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  select * into session from private.my_session();
  if session.id is null then
    return jsonb_build_object('ok', false, 'reason', 'session_missing');
  end if;
  if row.status = 'suspended' then
    if not coalesce(quiet, false) then
      perform private.log_security_event(ws, uid, 'member_suspended', 'medium', 'open_workspace', 'suspended', 'member', row.id);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'suspended');
  end if;
  if row.sessions_valid_after is not null and session.created_at <= row.sessions_valid_after then
    if not coalesce(quiet, false) then
      perform private.log_security_event(ws, uid, 'session_ended', 'low', 'open_workspace', 'session_ended', 'member', row.id);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'session_ended');
  end if;
  return jsonb_build_object('ok', true, 'role', row.role);
end;
$$;

revoke execute on function public.my_access(uuid, boolean) from public, anon;
grant execute on function public.my_access(uuid, boolean) to authenticated;

/** The caller's signed-in sessions, newest first, marking the one making this request. */
create function public.my_sessions()
returns table (id uuid, created_at timestamptz, last_active_at timestamptz, user_agent text, ip text, current boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.created_at, coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at), s.user_agent, host(s.ip),
    s.id = (select me.id from private.my_session() me)
  from auth.sessions s
  where s.user_id = (select auth.uid())
    and exists (select 1 from private.my_session())
    and (s.not_after is null or s.not_after > now())
  order by s.created_at desc
  limit 100;
$$;

/** Ends one of the caller's own sessions: that device is signed out at its next request. */
create function public.end_my_session(session uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
begin
  if not exists (select 1 from private.my_session()) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from auth.sessions s where s.id = session and s.user_id = uid;
  return found;
end;
$$;

revoke execute on function public.my_sessions() from public, anon;
grant execute on function public.my_sessions() to authenticated;
revoke execute on function public.end_my_session(uuid) from public, anon;
grant execute on function public.end_my_session(uuid) to authenticated;

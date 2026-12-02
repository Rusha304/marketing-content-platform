create extension if not exists pgcrypto with schema extensions;

-- Helpers that policies call. Not exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.workspace_role as enum ('owner', 'editor', 'reviewer');

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.workspace_role not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create index workspace_members_user_id_idx on public.workspace_members (user_id);

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  role public.workspace_role not null,
  -- Only the SHA-256 of the token is stored. The token itself is shown once.
  token_hash bytea not null unique,
  invited_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index workspace_invitations_one_pending_idx
  on public.workspace_invitations (workspace_id, email)
  where accepted_at is null;

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- No foreign key: the record outlives the account.
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id uuid,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_workspace_created_idx
  on public.audit_log (workspace_id, created_at desc);

alter table public.workspace_members enable row level security;
alter table public.workspace_invitations enable row level security;
alter table public.audit_log enable row level security;

-------------------------------------------------------------------------------
-- Membership helpers
-------------------------------------------------------------------------------

-- security definer so that policies on workspace_members can call these
-- without evaluating their own policy again.
create function private.is_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create function private.has_role(ws uuid, roles public.workspace_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws
      and m.user_id = (select auth.uid())
      and m.role = any (roles)
  );
$$;

revoke execute on function private.is_member(uuid) from public;
revoke execute on function private.has_role(uuid, public.workspace_role[]) from public;
grant execute on function private.is_member(uuid) to authenticated, service_role;
grant execute on function private.has_role(uuid, public.workspace_role[]) to authenticated, service_role;

-- The caller's workspaces, computed once per statement. Policies use these
-- with `in (select ...)` so the lookup is not repeated for every row.
create function private.my_workspace_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id from public.workspace_members m
  where m.user_id = (select auth.uid());
$$;

create function private.my_workspace_ids_with_role(roles public.workspace_role[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id from public.workspace_members m
  where m.user_id = (select auth.uid()) and m.role = any (roles);
$$;

revoke execute on function private.my_workspace_ids() from public;
revoke execute on function private.my_workspace_ids_with_role(public.workspace_role[]) from public;
grant execute on function private.my_workspace_ids() to authenticated, service_role;
grant execute on function private.my_workspace_ids_with_role(public.workspace_role[]) to authenticated, service_role;

create function private.current_user_id()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  return uid;
end;
$$;

create function private.require_owner(ws uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
begin
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return uid;
end;
$$;

create function private.audit(
  ws uuid, actor uuid, action text, entity text, entity_id uuid, data jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, data)
  values (ws, actor, action, entity, entity_id, coalesce(data, '{}'::jsonb));
$$;

revoke execute on function private.current_user_id() from public;
revoke execute on function private.require_owner(uuid) from public;
revoke execute on function private.audit(uuid, uuid, text, text, uuid, jsonb) from public;

-------------------------------------------------------------------------------
-- Policies and grants. Writes to membership go through the functions below.
-------------------------------------------------------------------------------

create policy workspaces_select on public.workspaces
  for select to authenticated
  using (id in (select private.my_workspace_ids()));

create policy workspaces_update on public.workspaces
  for update to authenticated
  using (id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])))
  with check (id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));

grant select on public.workspaces to authenticated;
grant update (name, timezone, default_language) on public.workspaces to authenticated;

create policy workspace_members_select on public.workspace_members
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.workspace_members to authenticated;
grant select, insert, update, delete on public.workspace_members to service_role;

-- Owners see pending invitations, but never the token hash.
create policy workspace_invitations_select on public.workspace_invitations
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));

grant select (id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at)
  on public.workspace_invitations to authenticated;
grant select, insert, update, delete on public.workspace_invitations to service_role;

create policy audit_log_select on public.audit_log
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids_with_role(array['owner']::public.workspace_role[])));

grant select on public.audit_log to authenticated;
grant select, insert on public.audit_log to service_role;

-------------------------------------------------------------------------------
-- Workspace functions
-------------------------------------------------------------------------------

create function public.create_workspace(workspace_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  ws uuid;
begin
  insert into public.workspaces (name) values (btrim(workspace_name)) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, uid, 'owner');
  perform private.audit(ws, uid, 'workspace.created', 'workspace', ws);
  return ws;
end;
$$;

-- Called after every sign-in. Creates a first workspace only for a user who
-- belongs to none, and is safe to call twice at the same time.
create function public.ensure_workspace(default_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  ws uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ensure_workspace:' || uid::text, 0));

  select m.workspace_id into ws
  from public.workspace_members m
  where m.user_id = uid
  order by m.created_at
  limit 1;

  if ws is null then
    ws := public.create_workspace(default_name);
  end if;
  return ws;
end;
$$;

-------------------------------------------------------------------------------
-- Member management. Owners only.
-------------------------------------------------------------------------------

create function public.list_workspace_members(ws uuid)
returns table (id uuid, user_id uuid, email text, role public.workspace_role, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.current_user_id();
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return query
    select m.id, m.user_id, u.email::text, m.role, m.created_at
    from public.workspace_members m
    join auth.users u on u.id = m.user_id
    where m.workspace_id = ws
    order by m.created_at;
end;
$$;

-- Returns the token once. Re-inviting the same address replaces the pending
-- invitation, so an old link stops working.
create function public.invite_member(ws uuid, invitee_email text, invitee_role public.workspace_role)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_owner(ws);
  normalized text := lower(btrim(invitee_email));
  new_token text := encode(extensions.gen_random_bytes(32), 'hex');
  invitation public.workspace_invitations;
begin
  if exists (
    select 1 from public.workspace_members m
    join auth.users u on u.id = m.user_id
    where m.workspace_id = ws and lower(u.email) = normalized
  ) then
    raise exception 'already_member' using errcode = '23505';
  end if;

  delete from public.workspace_invitations i
  where i.workspace_id = ws and i.email = normalized and i.accepted_at is null;

  insert into public.workspace_invitations (workspace_id, email, role, token_hash, invited_by)
  values (ws, normalized, invitee_role, sha256(convert_to(new_token, 'UTF8')), uid)
  returning * into invitation;

  perform private.audit(ws, uid, 'member.invited', 'invitation', invitation.id,
    jsonb_build_object('email', normalized, 'role', invitee_role));

  return query select invitation.id, new_token, invitation.expires_at;
end;
$$;

create function public.revoke_invitation(invitation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
  uid uuid;
  revoked_email text;
begin
  select i.workspace_id into ws from public.workspace_invitations i where i.id = invitation;
  uid := private.require_owner(ws);

  delete from public.workspace_invitations i
  where i.id = invitation and i.accepted_at is null
  returning i.email into revoked_email;

  if revoked_email is not null then
    perform private.audit(ws, uid, 'invitation.revoked', 'invitation', invitation,
      jsonb_build_object('email', revoked_email));
  end if;
end;
$$;

-- What the invite page shows. Anyone holding the token may see it.
create function public.get_invitation(invite_token text)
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
    and (select auth.uid()) is not null;
$$;

-- Joins the workspace if the token is valid, unexpired, unused and addressed
-- to the signed-in account's confirmed email.
create function public.accept_invitation(invite_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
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

create function public.change_member_role(member uuid, new_role public.workspace_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
  uid uuid;
  old_role public.workspace_role;
begin
  select m.workspace_id into ws from public.workspace_members m where m.id = member;
  uid := private.require_owner(ws);

  -- Serialises concurrent owner changes so two owners cannot demote each other.
  perform 1 from public.workspaces w where w.id = ws for update;

  select m.role into old_role from public.workspace_members m where m.id = member;
  if old_role = new_role then
    return;
  end if;

  if old_role = 'owner' and (
    select count(*) from public.workspace_members m
    where m.workspace_id = ws and m.role = 'owner'
  ) = 1 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;

  update public.workspace_members m set role = new_role where m.id = member;

  perform private.audit(ws, uid, 'member.role_changed', 'member', member,
    jsonb_build_object('from', old_role, 'to', new_role));
end;
$$;

create function public.remove_member(member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
  uid uuid;
  removed public.workspace_members;
begin
  select m.workspace_id into ws from public.workspace_members m where m.id = member;
  uid := private.require_owner(ws);

  perform 1 from public.workspaces w where w.id = ws for update;

  select * into removed from public.workspace_members m where m.id = member;

  if removed.role = 'owner' and (
    select count(*) from public.workspace_members m
    where m.workspace_id = ws and m.role = 'owner'
  ) = 1 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;

  delete from public.workspace_members m where m.id = member;

  perform private.audit(ws, uid, 'member.removed', 'member', member,
    jsonb_build_object('user_id', removed.user_id, 'role', removed.role));
end;
$$;

-------------------------------------------------------------------------------
-- Function grants: signed-in users only.
-------------------------------------------------------------------------------

grant execute on function public.create_workspace(text) to authenticated;
grant execute on function public.ensure_workspace(text) to authenticated;
grant execute on function public.list_workspace_members(uuid) to authenticated;
grant execute on function public.invite_member(uuid, text, public.workspace_role) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.get_invitation(text) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.change_member_role(uuid, public.workspace_role) to authenticated;
grant execute on function public.remove_member(uuid) to authenticated;

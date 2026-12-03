-- Signing in with Google or Microsoft, and policies that act like a
-- university's single sign-on: a workspace can require it, limit it to its
-- own domain or Microsoft tenant, ask people to sign in again after some
-- hours, and lose anyone the provider has cut off. The access gate from
-- 20261213100000_access.sql checks all of it on every request.

-------------------------------------------------------------------------------
-- How each session was signed in
-------------------------------------------------------------------------------

/**
 * A session that began with Google or Microsoft. Written once, right after
 * the sign-in, by register_session (which reads the provider from the
 * session's own records, never from the caller). A session without a row
 * here signed in some other way. The provider's refresh token, encrypted by
 * the app, lets the job runner ask whether the person is still there.
 */
create table public.session_logins (
  session_id uuid primary key,
  user_id uuid not null,
  provider text not null check (provider in ('google', 'azure')),
  -- Signed in through the local demo provider rather than the real one.
  demo boolean not null default false,
  email text check (email is null or char_length(email) <= 320),
  -- Google: the Workspace domain (the "hd" claim), absent for personal
  -- accounts. Microsoft: the email domain.
  hosted_domain text check (hosted_domain is null or char_length(hosted_domain) <= 253),
  -- Microsoft: the directory (tenant) id.
  tenant text check (tenant is null or char_length(tenant) <= 64),
  refresh_enc text check (refresh_enc is null or char_length(refresh_enc) <= 8192),
  signed_in_at timestamptz not null default now(),
  idp_checked_at timestamptz,
  idp_revoked_at timestamptz,
  idp_error text check (idp_error is null or char_length(idp_error) <= 300)
);

create index session_logins_user_idx on public.session_logins (user_id);
create index session_logins_due_idx on public.session_logins (idp_checked_at nulls first) where idp_revoked_at is null;

alter table public.session_logins enable row level security;
revoke all on public.session_logins from anon, authenticated;
grant select, update, delete on public.session_logins to service_role;

-------------------------------------------------------------------------------
-- A workspace's sign-in policy
-------------------------------------------------------------------------------

create table public.workspace_security (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  sso_required boolean not null default false,
  allowed_providers text[] not null default array['google', 'azure']
    check (cardinality(allowed_providers) between 1 and 2 and allowed_providers <@ array['google', 'azure']),
  -- Empty means any domain.
  allowed_domains text[] not null default '{}'
    check (cardinality(allowed_domains) <= 20 and array_to_string(allowed_domains, ' ') !~ '[^a-z0-9. -]'),
  -- Empty means any Microsoft tenant.
  azure_tenants text[] not null default '{}'
    check (cardinality(azure_tenants) <= 20 and array_to_string(azure_tenants, ' ') !~ '[^0-9a-f -]'),
  -- Sessions older than this sign in again. Null means no limit.
  reauth_hours int check (reauth_hours is null or reauth_hours between 1 and 720),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.workspace_security enable row level security;

create policy workspace_security_select on public.workspace_security
  for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

revoke insert, update, delete, truncate on public.workspace_security from anon, authenticated;
grant select on public.workspace_security to authenticated;
grant select on public.workspace_security to service_role;

/**
 * Why a session does not meet a workspace's policy, or null when it does.
 * A sign-in the provider has since cut off meets no policy at all.
 */
create function private.policy_refusal(policy public.workspace_security, login public.session_logins, session_started timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when login.idp_revoked_at is not null then 'idp_revoked'
    when policy.workspace_id is null then null
    when policy.reauth_hours is not null and session_started < now() - make_interval(hours => policy.reauth_hours) then 'reauth_required'
    when not policy.sso_required then null
    -- A real provider's sign-in counts only with a refresh token to check it by.
    when login.session_id is null or (not login.demo and login.refresh_enc is null) then 'sso_required'
    when not (login.provider = any (policy.allowed_providers)) then 'provider_not_allowed'
    when cardinality(policy.allowed_domains) > 0 and not (coalesce(login.hosted_domain, '') = any (policy.allowed_domains)) then 'domain_not_allowed'
    when login.provider = 'azure' and cardinality(policy.azure_tenants) > 0 and not (coalesce(login.tenant, '') = any (policy.azure_tenants)) then 'tenant_not_allowed'
    else null
  end;
$$;

-- The gate: active, a live session after any cut-off, and the workspace's policy met.
create or replace function private.my_memberships()
returns table (workspace_id uuid, role public.workspace_role)
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id, m.role
  from public.workspace_members m
  cross join private.my_session() s
  left join public.workspace_security p on p.workspace_id = m.workspace_id
  left join public.session_logins l on l.session_id = s.id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and (m.sessions_valid_after is null or s.created_at > m.sessions_valid_after)
    and private.policy_refusal(p, l, s.created_at) is null;
$$;

-------------------------------------------------------------------------------
-- Recording a sign-in
-------------------------------------------------------------------------------

/** Google's Workspace domain for an identity: the "hd" claim, which personal accounts lack. */
create function private.google_domain(identity jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(lower(coalesce(identity -> 'custom_claims' ->> 'hd', identity ->> 'hd')), '');
$$;

/** Microsoft's tenant for an identity: the "tid" claim, or the id in its issuer address. */
create function private.azure_tenant(identity jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(coalesce(
    nullif(identity -> 'custom_claims' ->> 'tid', ''),
    nullif(identity ->> 'tid', ''),
    substring(identity ->> 'iss' from '^https://login\.microsoftonline\.com/([0-9a-fA-F-]{36})/')
  ));
$$;

/**
 * Records how the caller's session was signed in, right after an OAuth
 * sign-in. The provider is read from the session's own records: the token
 * must say it began with OAuth within the last five minutes, and the
 * identity used is the one that signed in then. Nothing the caller passes
 * decides it; only the refresh token (encrypted by the app) is taken. Once
 * per session.
 */
create function public.register_session(refresh_enc text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  session record;
  oauth_at double precision;
  identity record;
  found_identities int;
begin
  select * into session from private.my_session();
  if session.id is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.session_logins l where l.session_id = session.id) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if session.created_at < now() - interval '5 minutes' then
    return jsonb_build_object('ok', false, 'reason', 'too_late');
  end if;
  select max((a ->> 'timestamp')::double precision) into oauth_at
  from jsonb_array_elements(coalesce((select auth.jwt()) -> 'amr', '[]'::jsonb)) a
  where a ->> 'method' = 'oauth' and jsonb_typeof(a -> 'timestamp') = 'number';
  if oauth_at is null or oauth_at < extract(epoch from now()) - 300 then
    return jsonb_build_object('ok', false, 'reason', 'not_oauth');
  end if;
  -- Which identity signed in. Supabase does not move an identity's
  -- last_sign_in_at on later sign-ins (it does rewrite its data), so: the
  -- person's only Google or Microsoft identity, or else the one touched in the
  -- last five minutes. When that still leaves two, nothing is recorded, and a
  -- workspace that requires Google or Microsoft refuses the session.
  select i.provider, i.identity_data, i.email into identity
  from auth.identities i
  where i.user_id = uid and i.provider in ('google', 'azure')
    and (
      (select count(*) from auth.identities o where o.user_id = uid and o.provider in ('google', 'azure')) = 1
      or greatest(i.last_sign_in_at, i.updated_at) >= now() - interval '5 minutes'
    )
  order by greatest(i.last_sign_in_at, i.updated_at) desc;
  get diagnostics found_identities = row_count;
  if identity.provider is null then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  if found_identities > 1 then
    return jsonb_build_object('ok', false, 'reason', 'ambiguous_identity');
  end if;
  -- No refresh token, no way to learn later that the provider cut the person
  -- off: such a sign-in does not count as Google's or Microsoft's at all.
  if coalesce(refresh_enc, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'no_refresh_token');
  end if;
  insert into public.session_logins (session_id, user_id, provider, email, hosted_domain, tenant, refresh_enc)
  values (
    session.id, uid, identity.provider, lower(identity.email),
    case when identity.provider = 'google' then private.google_domain(identity.identity_data)
      else nullif(lower(split_part(identity.email, '@', 2)), '') end,
    case when identity.provider = 'azure' then private.azure_tenant(identity.identity_data) end,
    refresh_enc
  );
  -- Checked at once: a token that cannot be read, or that the provider refuses, ends the session within moments.
  perform private.enqueue_idp_checks(null, interval '0 seconds', session.id);
  return jsonb_build_object('ok', true, 'provider', identity.provider);
end;
$$;

revoke execute on function public.register_session(text) from public, anon;
grant execute on function public.register_session(text) to authenticated;

-------------------------------------------------------------------------------
-- The local demo provider
-------------------------------------------------------------------------------

/**
 * People the local demo provider can sign in, standing in for a university's
 * Google or Microsoft accounts. Only the local seed and the tests write rows,
 * so a hosted database has none and the demo can sign nobody in there. The
 * app also refuses the demo unless it runs on localhost.
 */
create table public.demo_identities (
  email text primary key check (email = lower(email) and char_length(email) <= 320),
  provider text not null check (provider in ('google', 'azure')),
  name text not null check (char_length(name) between 1 and 100),
  hosted_domain text check (hosted_domain is null or char_length(hosted_domain) <= 253),
  tenant text check (tenant is null or char_length(tenant) <= 64),
  -- Turned off "at the provider": the next check cuts the person off.
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.demo_identities enable row level security;
revoke all on public.demo_identities from anon, authenticated;
grant select, insert, update, delete on public.demo_identities to service_role;

/** The demo provider's sign-in screen lists these. */
create function public.demo_identity_list()
returns table (email text, provider text, name text, hosted_domain text, disabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select d.email, d.provider, d.name, d.hosted_domain, d.disabled from public.demo_identities d order by d.provider, d.name;
$$;

/** What the provider's admin would do: turn an account off or on. */
create function public.set_demo_identity_disabled(identity_email text, off boolean)
returns boolean
language sql
security definer
set search_path = ''
as $$
  update public.demo_identities d set disabled = off where d.email = lower(identity_email) returning true;
$$;

/**
 * Records a demo sign-in. The demo provider signs in with a password derived
 * from a secret only it holds, so a password session for a demo identity,
 * just now, is the demo provider's.
 */
create function public.register_demo_session()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  session record;
  password_at double precision;
  demo public.demo_identities;
begin
  select * into session from private.my_session();
  if session.id is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select d.* into demo from public.demo_identities d join auth.users u on lower(u.email) = d.email where u.id = uid;
  if demo.email is null or demo.disabled then
    return jsonb_build_object('ok', false, 'reason', 'not_a_demo_identity');
  end if;
  if exists (select 1 from public.session_logins l where l.session_id = session.id) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select max((a ->> 'timestamp')::double precision) into password_at
  from jsonb_array_elements(coalesce((select auth.jwt()) -> 'amr', '[]'::jsonb)) a
  where a ->> 'method' = 'password' and jsonb_typeof(a -> 'timestamp') = 'number';
  if session.created_at < now() - interval '5 minutes' or password_at is null or password_at < extract(epoch from now()) - 300 then
    return jsonb_build_object('ok', false, 'reason', 'too_late');
  end if;
  insert into public.session_logins (session_id, user_id, provider, demo, email, hosted_domain, tenant)
  values (session.id, uid, demo.provider, true, demo.email, demo.hosted_domain, demo.tenant);
  return jsonb_build_object('ok', true, 'provider', demo.provider);
end;
$$;

revoke execute on function public.demo_identity_list() from public;
grant execute on function public.demo_identity_list() to anon, authenticated;
revoke execute on function public.set_demo_identity_disabled(text, boolean) from public;
grant execute on function public.set_demo_identity_disabled(text, boolean) to anon, authenticated;
revoke execute on function public.register_demo_session() from public, anon;
grant execute on function public.register_demo_session() to authenticated;

-------------------------------------------------------------------------------
-- Asking the provider whether a sign-in still stands
-------------------------------------------------------------------------------

/**
 * Queues a check for each sign-in due one: live, not cut off, held by someone
 * active somewhere, and not checked within `due`. The default is a little
 * under the 15-minute schedule, so each sign-in is checked at every tick.
 * Never-checked and longest-unchecked sign-ins go first.
 */
create function private.enqueue_idp_checks(only_workspace uuid default null, due interval default interval '14 minutes', only_session uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  login record;
  queued int := 0;
begin
  for login in
    select l.session_id,
      -- A job belongs to a workspace: the first one the person is active in (or the one asked about).
      coalesce(only_workspace, (
        select m.workspace_id from public.workspace_members m
        where m.user_id = l.user_id and m.status = 'active' order by m.created_at limit 1
      )) as workspace_id
    from public.session_logins l
    join auth.sessions s on s.id = l.session_id and (s.not_after is null or s.not_after > now())
    where l.idp_revoked_at is null
      and (l.refresh_enc is not null or l.demo)
      and (l.idp_checked_at is null or l.idp_checked_at < now() - due)
      and (only_session is null or l.session_id = only_session)
      and exists (
        select 1 from public.workspace_members m
        where m.user_id = l.user_id and m.status = 'active' and (only_workspace is null or m.workspace_id = only_workspace)
      )
    order by coalesce(l.idp_checked_at, l.signed_in_at)
    limit 500
  loop
    perform private.enqueue_job(login.workspace_id, 'check_idp_session', jsonb_build_object('session_id', login.session_id),
      'check_idp_session:' || login.session_id::text);
    queued := queued + 1;
  end loop;
  return queued;
end;
$$;

revoke execute on function private.enqueue_idp_checks(uuid, interval, uuid) from public;

select cron.schedule('idp-checks', '*/15 * * * *', $cron$select private.enqueue_idp_checks()$cron$);
select cron.schedule('session-logins-cleanup', '37 3 * * *',
  $cron$delete from public.session_logins l where not exists (select 1 from auth.sessions s where s.id = l.session_id)$cron$);

/** An owner's "check now": queues a check of every member's sign-in, a few times an hour at most. */
create function public.request_idp_check(ws uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    return private.deny(ws, 'permission_denied', 'request_idp_check', 'workspace', ws, 'not_owner');
  end if;
  perform private.take_rate_limit('idp_check', 6, interval '1 hour');
  return jsonb_build_object('ok', true, 'queued', private.enqueue_idp_checks(ws, interval '0 seconds'));
end;
$$;

revoke execute on function public.request_idp_check(uuid) from public, anon;
grant execute on function public.request_idp_check(uuid) to authenticated;

/**
 * The job runner's answer for one sign-in. A sign-in the provider refused is
 * cut off everywhere at once, and the owners of every workspace the person
 * is active in are alerted.
 */
create function public.record_idp_check(session uuid, outcome text, new_refresh_enc text default null, detail text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  login public.session_logins;
  ws uuid;
begin
  if outcome not in ('active', 'revoked', 'unknown') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.session_logins l
  set idp_checked_at = now(),
      idp_error = case when outcome = 'active' then null else left(detail, 300) end,
      refresh_enc = coalesce(nullif(new_refresh_enc, ''), l.refresh_enc),
      idp_revoked_at = case when outcome = 'revoked' then coalesce(l.idp_revoked_at, now()) else l.idp_revoked_at end
  where l.session_id = session
  returning * into login;
  if login.session_id is null or outcome <> 'revoked' then
    return;
  end if;
  for ws in select m.workspace_id from public.workspace_members m where m.user_id = login.user_id and m.status = 'active'
  loop
    perform private.log_security_event(ws, login.user_id, 'idp_revoked', 'high', 'sign_in_check', 'idp_revoked', 'session', session,
      jsonb_build_object('provider', login.provider, 'email', login.email, 'demo', login.demo));
  end loop;
end;
$$;

revoke execute on function public.record_idp_check(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.record_idp_check(uuid, text, text, text) to service_role;

-------------------------------------------------------------------------------
-- Owners set the policy; nobody locks themselves out
-------------------------------------------------------------------------------

/** A policy as given, checked and tidied; raises on anything invalid. */
create function private.policy_from(ws uuid, sso boolean, providers text[], domains text[], tenants text[], reauth int)
returns public.workspace_security
language plpgsql
immutable
set search_path = ''
as $$
declare
  policy public.workspace_security;
begin
  policy.workspace_id := ws;
  policy.sso_required := coalesce(sso, false);
  policy.allowed_providers := array(select distinct p from unnest(coalesce(providers, '{}')) p order by p);
  policy.allowed_domains := array(select distinct lower(btrim(d)) from unnest(coalesce(domains, '{}')) d where btrim(d) <> '' order by 1);
  policy.azure_tenants := array(select distinct lower(btrim(t)) from unnest(coalesce(tenants, '{}')) t where btrim(t) <> '' order by 1);
  policy.reauth_hours := reauth;
  if cardinality(policy.allowed_providers) = 0 or not (policy.allowed_providers <@ array['google', 'azure'])
     or cardinality(policy.allowed_domains) > 20
     or exists (select 1 from unnest(policy.allowed_domains) d where d !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$')
     or cardinality(policy.azure_tenants) > 20
     or exists (select 1 from unnest(policy.azure_tenants) t where t !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     or (reauth is not null and reauth not between 1 and 720) then
    raise exception 'invalid_policy' using errcode = '22023';
  end if;
  return policy;
end;
$$;

/**
 * Who a policy would shut out now: active members none of whose live
 * sessions meets it. A member with no live session is listed too, since
 * they would have to sign in the required way.
 */
create function public.preview_workspace_security(ws uuid, sso boolean, providers text[], domains text[], tenants text[], reauth int)
returns table (email text, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  policy public.workspace_security;
begin
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  policy := private.policy_from(ws, sso, providers, domains, tenants, reauth);
  return query
    select u.email::text,
      coalesce((
        select private.policy_refusal(policy, l, s.created_at)
        from auth.sessions s
        left join public.session_logins l on l.session_id = s.id
        where s.user_id = m.user_id and (s.not_after is null or s.not_after > now())
        order by (private.policy_refusal(policy, l, s.created_at) is null) desc, s.created_at desc
        limit 1
      ), 'not_signed_in')
    from public.workspace_members m
    join auth.users u on u.id = m.user_id
    where m.workspace_id = ws and m.status = 'active'
      and not exists (
        select 1 from auth.sessions s
        left join public.session_logins l on l.session_id = s.id
        where s.user_id = m.user_id and (s.not_after is null or s.not_after > now())
          and private.policy_refusal(policy, l, s.created_at) is null
      )
    order by u.email;
end;
$$;

revoke execute on function public.preview_workspace_security(uuid, boolean, text[], text[], text[], int) from public, anon;
grant execute on function public.preview_workspace_security(uuid, boolean, text[], text[], text[], int) to authenticated;

/** Saves a workspace's sign-in policy. Owners only, and never one the saving owner's own session fails. */
create function public.save_workspace_security(ws uuid, sso boolean, providers text[], domains text[], tenants text[], reauth int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  policy public.workspace_security;
  session record;
  login public.session_logins;
  refusal text;
begin
  if not private.is_member(ws) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    return private.deny(ws, 'permission_denied', 'save_workspace_security', 'workspace', ws, 'not_owner');
  end if;
  policy := private.policy_from(ws, sso, providers, domains, tenants, reauth);
  select * into session from private.my_session();
  select * into login from public.session_logins l where l.session_id = session.id;
  refusal := private.policy_refusal(policy, login, session.created_at);
  if refusal is not null then
    return jsonb_build_object('ok', false, 'locks_you_out', refusal);
  end if;
  insert into public.workspace_security (workspace_id, sso_required, allowed_providers, allowed_domains, azure_tenants, reauth_hours, updated_at, updated_by)
  values (ws, policy.sso_required, policy.allowed_providers, policy.allowed_domains, policy.azure_tenants, policy.reauth_hours, now(), uid)
  on conflict (workspace_id) do update set
    sso_required = excluded.sso_required, allowed_providers = excluded.allowed_providers,
    allowed_domains = excluded.allowed_domains, azure_tenants = excluded.azure_tenants,
    reauth_hours = excluded.reauth_hours, updated_at = now(), updated_by = uid;
  perform private.audit(ws, uid, 'security.policy_saved', 'workspace', ws, jsonb_build_object(
    'sso_required', policy.sso_required, 'providers', policy.allowed_providers, 'domains', policy.allowed_domains,
    'tenants', policy.azure_tenants, 'reauth_hours', policy.reauth_hours));
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.save_workspace_security(uuid, boolean, text[], text[], text[], int) from public, anon;
grant execute on function public.save_workspace_security(uuid, boolean, text[], text[], text[], int) to authenticated;

-------------------------------------------------------------------------------
-- Telling people why, and their sessions with how they signed in
-------------------------------------------------------------------------------

create or replace function public.my_access(ws uuid, quiet boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  row public.workspace_members;
  session record;
  policy public.workspace_security;
  login public.session_logins;
  refusal text;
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
  select * into policy from public.workspace_security p where p.workspace_id = ws;
  select * into login from public.session_logins l where l.session_id = session.id;
  refusal := private.policy_refusal(policy, login, session.created_at);
  if refusal is not null then
    if not coalesce(quiet, false) then
      perform private.log_security_event(ws, uid,
      case refusal when 'idp_revoked' then 'idp_revoked' when 'reauth_required' then 'reauth_required' else 'sso_denied' end::public.security_event_kind,
      case refusal when 'reauth_required' then 'low' else 'medium' end::public.security_severity,
      'open_workspace', refusal, 'member', row.id);
    end if;
    return jsonb_build_object('ok', false, 'reason', refusal,
      'providers', coalesce(to_jsonb(policy.allowed_providers), '["google", "azure"]'::jsonb));
  end if;
  return jsonb_build_object('ok', true, 'role', row.role);
end;
$$;

drop function public.my_sessions();

create function public.my_sessions()
returns table (id uuid, created_at timestamptz, last_active_at timestamptz, user_agent text, current boolean, provider text, demo boolean, revoked boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.created_at, coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at), s.user_agent,
    s.id = (select me.id from private.my_session() me), l.provider, coalesce(l.demo, false), l.idp_revoked_at is not null
  from auth.sessions s
  left join public.session_logins l on l.session_id = s.id
  where s.user_id = (select auth.uid())
    and exists (select 1 from private.my_session())
    and (s.not_after is null or s.not_after > now())
  order by s.created_at desc
  limit 100;
$$;

revoke execute on function public.my_sessions() from public, anon;
grant execute on function public.my_sessions() to authenticated;

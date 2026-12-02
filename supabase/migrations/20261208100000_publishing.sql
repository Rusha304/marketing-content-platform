-- M7: connected accounts and the publishing queue.
--
-- Tokens are encrypted by the app (AES-256-GCM) before they reach this
-- database and are never readable from the browser: authenticated users get
-- the account columns without them. A scheduled post is a row per approved
-- version and account (the idempotency key), and a publish_post job that runs
-- at its time; "publish now" is the same with the time set to now.

create type public.account_status as enum ('active', 'needs_reconnect', 'disconnected');
create type public.schedule_status as enum ('scheduled', 'publishing', 'published', 'failed', 'cancelled', 'needs_attention');

create table public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider public.channel not null,
  external_id text not null check (char_length(external_id) between 1 and 200),
  display_name text not null default '' check (char_length(display_name) <= 200),
  handle text check (char_length(handle) <= 200),
  access_token_enc text,
  refresh_token_enc text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  scopes text[] not null default '{}',
  -- Provider details that are not secret: a Bluesky PDS, a Page's linked Instagram id.
  meta jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object' and octet_length(meta::text) <= 8000),
  status public.account_status not null default 'active',
  connected_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider, external_id),
  unique (workspace_id, id)
);

create table public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  post_variant_id uuid not null,
  post_version_id uuid not null,
  social_account_id uuid not null,
  scheduled_at timestamptz not null,
  status public.schedule_status not null default 'scheduled',
  -- One row per approved version and account, so the same version is never queued twice.
  idempotency_key text not null unique,
  -- Instagram's label for content made with AI, chosen per post.
  ai_generated boolean not null default false,
  external_post_id text,
  permalink text,
  attempts int not null default 0,
  last_error text,
  error_code text,
  -- What a multi-step publish has done so far, so a retry resumes rather than restarts.
  provider_state jsonb not null default '{}'::jsonb check (jsonb_typeof(provider_state) = 'object'),
  published_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade,
  foreign key (workspace_id, post_version_id) references public.post_versions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, social_account_id) references public.social_accounts (workspace_id, id) on delete cascade
);

create index scheduled_posts_workspace_time_idx on public.scheduled_posts (workspace_id, scheduled_at);
create index scheduled_posts_post_idx on public.scheduled_posts (post_variant_id);

alter table public.social_accounts enable row level security;
alter table public.scheduled_posts enable row level security;

create policy social_accounts_select on public.social_accounts for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy scheduled_posts_select on public.scheduled_posts for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

-- Every column but the tokens.
grant select (id, workspace_id, provider, external_id, display_name, handle, expires_at, refresh_expires_at, scopes, meta,
  status, connected_by, created_at, updated_at) on public.social_accounts to authenticated;
grant select on public.scheduled_posts to authenticated;
grant select, insert, update, delete on public.social_accounts, public.scheduled_posts to service_role;

-- The same, as a view, for code that should not even name the token columns.
create view public.social_accounts_safe with (security_invoker = true) as
  select id, workspace_id, provider, external_id, display_name, handle, expires_at, refresh_expires_at, scopes, meta,
    status, connected_by, created_at, updated_at
  from public.social_accounts;
grant select on public.social_accounts_safe to authenticated, service_role;

-------------------------------------------------------------------------------
-- Post status follows its schedules
-------------------------------------------------------------------------------

-- An approved post is scheduled while something is queued for it, publishing
-- while a publish runs, published once one has gone out and nothing else is
-- pending, failed when its only outcomes are failures, and approved again when
-- everything was cancelled.
create function private.sync_post_status(post uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  next public.post_status;
begin
  select case
    when bool_or(s.status = 'publishing') then 'publishing'
    when bool_or(s.status = 'scheduled') then 'scheduled'
    when bool_or(s.status = 'published') then 'published'
    when bool_or(s.status in ('failed', 'needs_attention')) then 'failed'
    else 'approved'
  end::public.post_status into next
  from public.scheduled_posts s
  join public.post_variants p on p.id = s.post_variant_id and p.approved_version_id = s.post_version_id
  where s.post_variant_id = post;
  update public.post_variants p set status = coalesce(next, 'approved'), updated_at = now()
  where p.id = post and p.status in ('approved', 'scheduled', 'publishing', 'published', 'failed');
end;
$$;

revoke execute on function private.sync_post_status(uuid) from public;

-- For the job runner, after it changes a schedule.
create function public.sync_post_status(post uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.sync_post_status(post);
$$;
revoke execute on function public.sync_post_status(uuid) from public, anon, authenticated;
grant execute on function public.sync_post_status(uuid) to service_role;

-------------------------------------------------------------------------------
-- Connecting accounts (owners only)
-------------------------------------------------------------------------------

-- Saves an account after its connection step, with tokens the app encrypted.
-- Connecting the same account again refreshes its tokens.
create function public.connect_social_account(
  ws uuid,
  account_provider public.channel,
  account_external_id text,
  account_display_name text,
  account_handle text,
  access_enc text,
  refresh_enc text,
  access_expires timestamptz,
  refresh_expires timestamptz,
  account_scopes text[],
  account_meta jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  account uuid;
begin
  if not private.has_role(ws, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if access_enc is null or access_enc !~ '^v1\.[A-Za-z0-9_-]+$' or (refresh_enc is not null and refresh_enc !~ '^v1\.[A-Za-z0-9_-]+$') then
    raise exception 'invalid_account' using errcode = '22023';
  end if;
  insert into public.social_accounts (workspace_id, provider, external_id, display_name, handle, access_token_enc, refresh_token_enc,
    expires_at, refresh_expires_at, scopes, meta, status, connected_by)
  values (ws, account_provider, account_external_id, left(coalesce(account_display_name, ''), 200), left(account_handle, 200), access_enc,
    refresh_enc, access_expires, refresh_expires, coalesce(account_scopes, '{}'), coalesce(account_meta, '{}'), 'active', uid)
  on conflict (workspace_id, provider, external_id) do update set
    display_name = excluded.display_name, handle = excluded.handle, access_token_enc = excluded.access_token_enc,
    refresh_token_enc = excluded.refresh_token_enc, expires_at = excluded.expires_at, refresh_expires_at = excluded.refresh_expires_at,
    scopes = excluded.scopes, meta = excluded.meta, status = 'active', connected_by = uid, updated_at = now()
  returning id into account;
  perform private.audit(ws, uid, 'account.connected', 'social_account', account,
    jsonb_build_object('provider', account_provider, 'name', account_display_name));
  return account;
end;
$$;

-- Disconnects an account: its tokens are deleted and anything queued for it is cancelled.
create function public.disconnect_social_account(account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.social_accounts;
  queued record;
begin
  select * into row from public.social_accounts a where a.id = account;
  if row.id is null or not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.social_accounts a
  set status = 'disconnected', access_token_enc = null, refresh_token_enc = null, updated_at = now()
  where a.id = account;
  for queued in
    update public.scheduled_posts s set status = 'cancelled', updated_at = now()
    where s.social_account_id = account and s.status in ('scheduled', 'failed', 'needs_attention')
    returning s.id, s.post_variant_id
  loop
    update public.jobs j set status = 'done', finished_at = now()
    where j.dedupe_key = 'publish_post:' || queued.id::text and j.status = 'queued';
    perform private.sync_post_status(queued.post_variant_id);
  end loop;
  perform private.audit(row.workspace_id, uid, 'account.disconnected', 'social_account', account,
    jsonb_build_object('provider', row.provider, 'name', row.display_name));
end;
$$;

-------------------------------------------------------------------------------
-- Scheduling (owners and editors)
-------------------------------------------------------------------------------

-- Schedules a post's approved version to an account of its channel. A time
-- in the past (or now) means publish now. The same version and account are
-- queued once; scheduling them again after a cancellation reuses that row.
create function public.schedule_post(post uuid, account uuid, publish_at timestamptz, ai_label boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  acct public.social_accounts;
  key text;
  existing public.scheduled_posts;
  scheduled uuid;
  due timestamptz := greatest(coalesce(publish_at, now()), now());
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('approved', 'scheduled', 'published', 'failed') or row.approved_version_id is null then
    raise exception 'not_approved' using errcode = '22023';
  end if;
  select * into acct from public.social_accounts a where a.id = account and a.workspace_id = row.workspace_id;
  if acct.id is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if acct.provider <> row.channel then
    raise exception 'wrong_channel' using errcode = '22023';
  end if;
  if acct.status <> 'active' then
    raise exception 'account_inactive' using errcode = '22023';
  end if;
  if publish_at > now() + interval '1 year' then
    raise exception 'invalid_time' using errcode = '22023';
  end if;

  key := row.approved_version_id::text || ':' || account::text;
  select * into existing from public.scheduled_posts s where s.idempotency_key = key for update;
  if existing.id is not null then
    if existing.status in ('published', 'publishing') then
      raise exception 'already_published' using errcode = '22023';
    end if;
    if existing.status = 'scheduled' then
      raise exception 'already_scheduled' using errcode = '22023';
    end if;
    update public.scheduled_posts s set status = 'scheduled', scheduled_at = due, ai_generated = coalesce(ai_label, false),
      attempts = 0, last_error = null, error_code = null, created_by = uid, updated_at = now()
    where s.id = existing.id;
    scheduled := existing.id;
  else
    insert into public.scheduled_posts (workspace_id, post_variant_id, post_version_id, social_account_id, scheduled_at,
      idempotency_key, ai_generated, created_by)
    values (row.workspace_id, post, row.approved_version_id, account, due, key, coalesce(ai_label, false), uid)
    returning id into scheduled;
  end if;
  perform private.enqueue_job(row.workspace_id, 'publish_post', jsonb_build_object('scheduled_post_id', scheduled),
    'publish_post:' || scheduled::text, due);
  -- A job left from an earlier run of this row goes to the new time.
  update public.jobs j set run_at = due where j.dedupe_key = 'publish_post:' || scheduled::text and j.status = 'queued';
  perform private.sync_post_status(post);
  perform private.audit(row.workspace_id, uid, 'post.scheduled', 'scheduled_post', scheduled,
    jsonb_build_object('post', post, 'account', account, 'at', due));
  return scheduled;
end;
$$;

-- Moves a scheduled post to another time, while it is still waiting.
create function public.reschedule_post(scheduled uuid, publish_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.scheduled_posts;
  due timestamptz := greatest(publish_at, now());
begin
  select * into row from public.scheduled_posts s where s.id = scheduled for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'scheduled' then
    raise exception 'not_scheduled' using errcode = '22023';
  end if;
  if publish_at is null or publish_at > now() + interval '1 year' then
    raise exception 'invalid_time' using errcode = '22023';
  end if;
  update public.scheduled_posts s set scheduled_at = due, updated_at = now() where s.id = scheduled;
  update public.jobs j set run_at = due where j.dedupe_key = 'publish_post:' || scheduled::text and j.status = 'queued';
  perform private.audit(row.workspace_id, uid, 'post.rescheduled', 'scheduled_post', scheduled, jsonb_build_object('at', due));
end;
$$;

-- Cancels a post that has not gone out.
create function public.cancel_scheduled_post(scheduled uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.scheduled_posts;
begin
  select * into row from public.scheduled_posts s where s.id = scheduled for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('scheduled', 'failed', 'needs_attention') then
    raise exception 'not_cancellable' using errcode = '22023';
  end if;
  update public.scheduled_posts s set status = 'cancelled', updated_at = now() where s.id = scheduled;
  update public.jobs j set status = 'done', finished_at = now()
  where j.dedupe_key = 'publish_post:' || scheduled::text and j.status = 'queued';
  perform private.sync_post_status(row.post_variant_id);
  perform private.audit(row.workspace_id, uid, 'post.cancelled', 'scheduled_post', scheduled, '{}'::jsonb);
end;
$$;

-- Tries a failed post again now. For one that "needs attention", the person
-- confirms they checked the account and it did not go out.
create function public.retry_scheduled_post(scheduled uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.scheduled_posts;
begin
  select * into row from public.scheduled_posts s where s.id = scheduled for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('failed', 'needs_attention') then
    raise exception 'not_retryable' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.post_variants p where p.id = row.post_variant_id and p.approved_version_id = row.post_version_id
  ) then
    raise exception 'not_approved' using errcode = '22023';
  end if;
  -- After "needs attention" the person has checked: what was sent did not arrive, so start over.
  update public.scheduled_posts s set status = 'scheduled', scheduled_at = now(), attempts = 0, last_error = null, error_code = null,
    provider_state = case when row.status = 'needs_attention' then '{}'::jsonb else s.provider_state end, updated_at = now()
  where s.id = scheduled;
  perform private.enqueue_job(row.workspace_id, 'publish_post', jsonb_build_object('scheduled_post_id', scheduled),
    'publish_post:' || scheduled::text);
  perform private.sync_post_status(row.post_variant_id);
  perform private.audit(row.workspace_id, uid, 'post.publish_retried', 'scheduled_post', scheduled, '{}'::jsonb);
end;
$$;

-- Reopening an approved post now also cancels whatever is queued from its
-- approved version (the person confirmed this in the app first).
create or replace function public.reopen_post(post uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  queued record;
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('approved', 'scheduled', 'failed', 'published') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if exists (select 1 from public.scheduled_posts s where s.post_variant_id = post and s.status = 'publishing') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  for queued in
    update public.scheduled_posts s set status = 'cancelled', updated_at = now()
    where s.post_variant_id = post and s.status in ('scheduled', 'failed', 'needs_attention')
    returning s.id
  loop
    update public.jobs j set status = 'done', finished_at = now()
    where j.dedupe_key = 'publish_post:' || queued.id::text and j.status = 'queued';
    perform private.audit(row.workspace_id, uid, 'post.cancelled', 'scheduled_post', queued.id, jsonb_build_object('reason', 'reopened'));
  end loop;
  update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
  perform private.audit(row.workspace_id, uid, 'post.reopened', 'post_variant', post,
    jsonb_build_object('from', row.status, 'version_id', row.approved_version_id));
end;
$$;

-------------------------------------------------------------------------------
-- Token refresh
-------------------------------------------------------------------------------

-- Queues a refresh for every active account whose token expires within seven
-- days. Bluesky sessions are renewed when they are used, so it is left out.
create function private.enqueue_token_refreshes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account record;
begin
  for account in
    select a.id, a.workspace_id from public.social_accounts a
    where a.status = 'active' and a.provider <> 'bluesky' and a.expires_at is not null and a.expires_at < now() + interval '7 days'
  loop
    perform private.enqueue_job(account.workspace_id, 'refresh_token', jsonb_build_object('account_id', account.id),
      'refresh_token:' || account.id::text);
  end loop;
end;
$$;

revoke execute on function private.enqueue_token_refreshes() from public;

select cron.schedule('refresh-tokens', '17 3 * * *', $$ select private.enqueue_token_refreshes() $$);

revoke execute on function public.connect_social_account(uuid, public.channel, text, text, text, text, text, timestamptz, timestamptz, text[], jsonb) from public, anon;
revoke execute on function public.disconnect_social_account(uuid) from public, anon;
revoke execute on function public.schedule_post(uuid, uuid, timestamptz, boolean) from public, anon;
revoke execute on function public.reschedule_post(uuid, timestamptz) from public, anon;
revoke execute on function public.cancel_scheduled_post(uuid) from public, anon;
revoke execute on function public.retry_scheduled_post(uuid) from public, anon;
grant execute on function public.connect_social_account(uuid, public.channel, text, text, text, text, text, timestamptz, timestamptz, text[], jsonb) to authenticated;
grant execute on function public.disconnect_social_account(uuid) to authenticated;
grant execute on function public.schedule_post(uuid, uuid, timestamptz, boolean) to authenticated;
grant execute on function public.reschedule_post(uuid, timestamptz) to authenticated;
grant execute on function public.cancel_scheduled_post(uuid) to authenticated;
grant execute on function public.retry_scheduled_post(uuid) to authenticated;

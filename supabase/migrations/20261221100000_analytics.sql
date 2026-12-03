-- M16: analytics. Everything the board shows: the app's own published posts
-- and the videos imported from connected Instagram and Facebook accounts, a
-- metrics snapshot per item per day, and each account's sync state. Members
-- read; only the job runner writes, apart from a person's content type and the
-- "Sync now" request below.

create type public.content_origin as enum ('app_post', 'imported');
create type public.media_kind as enum ('reel', 'video', 'image', 'carousel', 'text');
create type public.sync_status as enum ('idle', 'running', 'ok', 'failed', 'needs_scopes', 'unsupported');

create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  origin public.content_origin not null,
  social_account_id uuid not null,
  provider public.channel not null,
  external_id text not null check (char_length(external_id) between 1 and 300),
  scheduled_post_id uuid references public.scheduled_posts (id) on delete set null,
  post_variant_id uuid references public.post_variants (id) on delete set null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  media_kind public.media_kind not null,
  -- Written by someone else: shown as text, given to models only as data.
  caption text not null default '' check (char_length(caption) <= 5000),
  permalink text check (permalink is null or (permalink ~ '^https?://' and char_length(permalink) <= 2048)),
  published_at timestamptz not null,
  duration_sec real check (duration_sec is null or duration_sec >= 0),
  language text check (language is null or private.valid_language_tags(array[language])),
  language_source public.label_source,
  content_type public.content_type,
  content_type_source public.label_source,
  content_type_confidence real check (content_type_confidence is null or (content_type_confidence >= 0 and content_type_confidence <= 1)),
  -- When the classifier last looked at it; cleared when the caption changes.
  classified_at timestamptz,
  latest_views bigint check (latest_views is null or latest_views >= 0),
  latest_reach bigint check (latest_reach is null or latest_reach >= 0),
  latest_likes bigint check (latest_likes is null or latest_likes >= 0),
  latest_comments bigint check (latest_comments is null or latest_comments >= 0),
  latest_shares bigint check (latest_shares is null or latest_shares >= 0),
  latest_saves bigint check (latest_saves is null or latest_saves >= 0),
  latest_watch_time_sec double precision check (latest_watch_time_sec is null or latest_watch_time_sec >= 0),
  latest_avg_watch_sec real check (latest_avg_watch_sec is null or latest_avg_watch_sec >= 0),
  metrics_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider, external_id),
  unique (workspace_id, id),
  foreign key (workspace_id, social_account_id) references public.social_accounts (workspace_id, id) on delete cascade,
  constraint content_items_type_labelled check ((content_type is null) = (content_type_source is null))
);

create index content_items_workspace_time_idx on public.content_items (workspace_id, published_at desc);
create index content_items_account_idx on public.content_items (social_account_id, published_at desc);
create index content_items_campaign_idx on public.content_items (campaign_id) where campaign_id is not null;
create index content_items_post_idx on public.content_items (post_variant_id) where post_variant_id is not null;

create table public.metric_snapshots (
  content_item_id uuid not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  views bigint check (views is null or views >= 0),
  reach bigint check (reach is null or reach >= 0),
  likes bigint check (likes is null or likes >= 0),
  comments bigint check (comments is null or comments >= 0),
  shares bigint check (shares is null or shares >= 0),
  saves bigint check (saves is null or saves >= 0),
  watch_time_sec double precision check (watch_time_sec is null or watch_time_sec >= 0),
  avg_watch_sec real check (avg_watch_sec is null or avg_watch_sec >= 0),
  -- The platform's own answer, for when metric names change again.
  raw jsonb check (raw is null or (jsonb_typeof(raw) = 'object' and octet_length(raw::text) <= 4096)),
  captured_at timestamptz not null default now(),
  primary key (content_item_id, day),
  foreign key (workspace_id, content_item_id) references public.content_items (workspace_id, id) on delete cascade
);

create index metric_snapshots_workspace_day_idx on public.metric_snapshots (workspace_id, day);

create table public.analytics_syncs (
  social_account_id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  status public.sync_status not null default 'idle',
  -- Where an import that spans several job steps carries on.
  cursor jsonb not null default '{}'::jsonb check (jsonb_typeof(cursor) = 'object' and octet_length(cursor::text) <= 2000),
  -- Metrics the platform refused for this account ("reel:ig_reels_avg_watch_time").
  unsupported_metrics text[] not null default '{}' check (cardinality(unsupported_metrics) <= 50),
  item_count int not null default 0 check (item_count >= 0),
  last_synced_at timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 40),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, social_account_id) references public.social_accounts (workspace_id, id) on delete cascade
);

create trigger content_items_touch before update on public.content_items
  for each row execute function private.touch_updated_at();

-------------------------------------------------------------------------------
-- Row-level security: members read; nobody writes directly
-------------------------------------------------------------------------------

alter table public.content_items enable row level security;
alter table public.metric_snapshots enable row level security;
alter table public.analytics_syncs enable row level security;

create policy content_items_select on public.content_items for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy metric_snapshots_select on public.metric_snapshots for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy analytics_syncs_select on public.analytics_syncs for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.content_items, public.metric_snapshots, public.analytics_syncs to authenticated;
grant select, insert, update, delete on public.content_items, public.metric_snapshots, public.analytics_syncs to service_role;

-------------------------------------------------------------------------------
-- The app's own posts become items when they are published
-------------------------------------------------------------------------------

-- Creates (or links) the item of a published post and queues metric reads an
-- hour, a day and a week later.
create function private.track_published(scheduled public.scheduled_posts)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.post_variants;
  account public.social_accounts;
  item uuid;
begin
  if scheduled.status <> 'published' or scheduled.external_post_id is null then
    return null;
  end if;
  select * into post from public.post_variants p where p.id = scheduled.post_variant_id;
  select * into account from public.social_accounts a where a.id = scheduled.social_account_id;
  if post.id is null or account.id is null then
    return null;
  end if;
  insert into public.content_items (
    workspace_id, origin, social_account_id, provider, external_id, scheduled_post_id, post_variant_id, campaign_id,
    media_kind, caption, permalink, published_at, language, language_source,
    content_type, content_type_source, content_type_confidence
  ) values (
    scheduled.workspace_id, 'app_post', account.id, account.provider, left(scheduled.external_post_id, 300),
    scheduled.id, post.id, post.campaign_id,
    case when post.format = 'carousel' then 'carousel'::public.media_kind else 'image'::public.media_kind end,
    left(post.caption, 5000),
    case when scheduled.permalink ~ '^https?://' and char_length(scheduled.permalink) <= 2048 then scheduled.permalink end,
    coalesce(scheduled.published_at, now()),
    case when private.valid_language_tags(array[post.language]) then post.language end,
    case when private.valid_language_tags(array[post.language]) then 'campaign'::public.label_source end,
    post.content_type, post.content_type_source, post.content_type_confidence
  )
  -- An imported row with the same id is the same post: it becomes the app's.
  on conflict (workspace_id, provider, external_id) do update
    set origin = 'app_post', scheduled_post_id = excluded.scheduled_post_id, post_variant_id = excluded.post_variant_id,
        campaign_id = excluded.campaign_id
  returning id into item;
  return item;
end;
$$;

revoke execute on function private.track_published(public.scheduled_posts) from public;

create function private.track_published_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item uuid;
begin
  if new.status <> 'published' or new.external_post_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'published' and old.external_post_id is not distinct from new.external_post_id then
    return new;
  end if;
  item := private.track_published(new);
  if item is not null then
    perform private.enqueue_job(new.workspace_id, 'sync_metrics', jsonb_build_object('account', new.social_account_id, 'item', item),
      'sync_metrics:' || item::text || ':1h', now() + interval '1 hour');
    perform private.enqueue_job(new.workspace_id, 'sync_metrics', jsonb_build_object('account', new.social_account_id, 'item', item),
      'sync_metrics:' || item::text || ':24h', now() + interval '24 hours');
    perform private.enqueue_job(new.workspace_id, 'sync_metrics', jsonb_build_object('account', new.social_account_id, 'item', item),
      'sync_metrics:' || item::text || ':7d', now() + interval '7 days');
  end if;
  return new;
end;
$$;

revoke execute on function private.track_published_trigger() from public;

create trigger scheduled_posts_track_published after insert or update of status, external_post_id on public.scheduled_posts
  for each row execute function private.track_published_trigger();

-- Posts published before analytics existed (the first real Bluesky post, say).
select private.track_published(s) from public.scheduled_posts s
where s.status = 'published' and s.external_post_id is not null;

-- A post's type, changed by the classifier or a person, follows to its items,
-- unless a person labelled the item itself to something else.
create function private.post_type_to_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A person's label on the post always reaches its items. Otherwise an item
  -- follows unless a person labelled it, or it still shows the post's
  -- previous label.
  update public.content_items i
  set content_type = new.content_type, content_type_source = new.content_type_source,
      content_type_confidence = new.content_type_confidence
  where i.post_variant_id = new.id and i.workspace_id = new.workspace_id
    and (new.content_type_source = 'person'
      or i.content_type_source is distinct from 'person'
      or i.content_type is not distinct from old.content_type);
  return new;
end;
$$;

revoke execute on function private.post_type_to_items() from public;

create trigger post_variants_type_to_items after update of content_type, content_type_source on public.post_variants
  for each row
  when (old.content_type is distinct from new.content_type or old.content_type_source is distinct from new.content_type_source)
  execute function private.post_type_to_items();

-------------------------------------------------------------------------------
-- Disconnecting deletes imported data; a Meta deletion request deletes all
-------------------------------------------------------------------------------

-- An import that was already running when its account was disconnected or
-- wiped must not write the videos back. The share lock waits for a disconnect
-- in progress (which holds the account's row) and then sees its outcome; a
-- disconnect that starts later waits for this insert, then deletes it.
create function private.guard_import()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.social_accounts;
begin
  if new.origin <> 'imported' then
    return new;
  end if;
  select * into account from public.social_accounts a
  where a.id = new.social_account_id and a.workspace_id = new.workspace_id
  for share;
  if account.id is null or account.status <> 'active' or account.external_id like 'removed:%' then
    return null;
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_import() from public;

create trigger content_items_guard_import before insert on public.content_items
  for each row execute function private.guard_import();

-- Nor does a late sync record state for such an account.
create function private.guard_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.social_accounts a
  where a.id = new.social_account_id and a.workspace_id = new.workspace_id
    and a.status = 'active' and a.external_id not like 'removed:%'
  for share;
  if not found then
    return null;
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_sync() from public;

create trigger analytics_syncs_guard before insert or update on public.analytics_syncs
  for each row execute function private.guard_sync();

-- A trigger rather than a change to the disconnect and revoke functions, so
-- every way an account is disconnected or wiped is covered.
create function private.forget_account_analytics()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  wiped boolean := new.external_id like 'removed:%' and old.external_id not like 'removed:%';
  disconnected boolean := new.status = 'disconnected' and old.status <> 'disconnected';
begin
  if not wiped and not disconnected then
    return new;
  end if;
  if wiped then
    -- Everything that came from the platform, the app's own posts' numbers too.
    delete from public.content_items i where i.social_account_id = new.id;
  else
    delete from public.content_items i where i.social_account_id = new.id and i.origin = 'imported';
  end if;
  delete from public.analytics_syncs s where s.social_account_id = new.id;
  update public.jobs j set status = 'done', finished_at = now()
  where j.workspace_id = new.workspace_id and j.status = 'queued'
    and j.type in ('sync_account_media', 'sync_metrics') and j.payload ->> 'account' = new.id::text;
  return new;
end;
$$;

revoke execute on function private.forget_account_analytics() from public;

create trigger social_accounts_forget_analytics after update of status, external_id on public.social_accounts
  for each row execute function private.forget_account_analytics();

-------------------------------------------------------------------------------
-- What people can do
-------------------------------------------------------------------------------

-- Owners and editors label an item; the classifier never replaces it. An app
-- post's own type follows, since it is the same content.
create function public.set_item_content_type(item uuid, new_type public.content_type)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.content_items;
begin
  if new_type is null then
    raise exception 'invalid_type' using errcode = '22023';
  end if;
  select * into row from public.content_items i where i.id = item for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.content_items i
  set content_type = new_type, content_type_source = 'person', content_type_confidence = null
  where i.id = item;
  if row.post_variant_id is not null then
    update public.post_variants p
    set content_type = new_type, content_type_source = 'person', content_type_confidence = null
    where p.id = row.post_variant_id and p.workspace_id = row.workspace_id;
  end if;
  perform private.audit(row.workspace_id, uid, 'content.content_type_set', 'content_item', item,
    jsonb_build_object('from', row.content_type, 'to', new_type, 'origin', row.origin));
end;
$$;

revoke execute on function public.set_item_content_type(uuid, public.content_type) from public, anon;
grant execute on function public.set_item_content_type(uuid, public.content_type) to authenticated;

-- Whether an account's import is queued or running: queuing it again would
-- replace its next-page cursor and start it over.
create function private.sync_under_way(account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.jobs j
    where j.dedupe_key = 'sync_account_media:' || account::text and j.status in ('queued', 'running')
  );
$$;

revoke execute on function private.sync_under_way(uuid) from public;

-- "Sync now": queues every connected account of the workspace that is not
-- already syncing. Owners and editors, six times an hour each.
create function public.request_analytics_sync(ws uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  account record;
  queued int := 0;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('analytics_sync', 6, interval '1 hour');
  for account in
    select a.id from public.social_accounts a where a.workspace_id = ws and a.status = 'active'
      and not private.sync_under_way(a.id)
  loop
    perform private.enqueue_job(ws, 'sync_account_media', jsonb_build_object('account', account.id),
      'sync_account_media:' || account.id::text);
    queued := queued + 1;
  end loop;
  return queued;
end;
$$;

revoke execute on function public.request_analytics_sync(uuid) from public, anon;
grant execute on function public.request_analytics_sync(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Schedules
-------------------------------------------------------------------------------

-- Every six hours, every active account not already syncing is synced.
create function private.enqueue_analytics_syncs()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account record;
begin
  for account in
    select a.id, a.workspace_id from public.social_accounts a where a.status = 'active'
      and not private.sync_under_way(a.id)
  loop
    perform private.enqueue_job(account.workspace_id, 'sync_account_media', jsonb_build_object('account', account.id),
      'sync_account_media:' || account.id::text);
  end loop;
end;
$$;

revoke execute on function private.enqueue_analytics_syncs() from public;

select cron.schedule('analytics-sync', '41 */6 * * *', $$ select private.enqueue_analytics_syncs() $$);

-- Daily snapshots are kept for 30 days; older ones thin to the last of each
-- week, which keeps the 500 MB database in bounds.
create function private.thin_metric_snapshots()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.metric_snapshots s
  where s.day < current_date - 30
    and exists (
      select 1 from public.metric_snapshots t
      where t.content_item_id = s.content_item_id
        and date_trunc('week', t.day) = date_trunc('week', s.day)
        and t.day > s.day
    );
$$;

revoke execute on function private.thin_metric_snapshots() from public;

select cron.schedule('metric-snapshots-thin', '29 4 * * *', $$ select private.thin_metric_snapshots() $$);

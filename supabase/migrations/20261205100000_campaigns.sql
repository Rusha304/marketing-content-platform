-- M4: campaigns, their brief and posts, flags for people to resolve, and
-- per-user rate limits. People change these only through the functions below;
-- the job runner writes drafts with the service role.

-------------------------------------------------------------------------------
-- Types
-------------------------------------------------------------------------------

-- The spec's draft, generating, ready and archived, plus needs_model and
-- failed, which mean the same as for sources.
create type public.campaign_status as enum ('draft', 'generating', 'needs_model', 'ready', 'failed', 'archived');
create type public.channel as enum ('bluesky', 'linkedin', 'instagram', 'facebook');
create type public.campaign_objective as enum ('promotion', 'launch', 'event', 'awareness');
create type public.desired_action as enum ('buy', 'book', 'quote', 'visit', 'contact', 'learn_more', 'sign_up');
create type public.post_format as enum ('single', 'carousel');
create type public.post_status as enum (
  'draft', 'in_review', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'failed'
);
create type public.flag_kind as enum ('missing_fact', 'unverified_claim', 'over_limit');
create type public.flag_status as enum ('open', 'resolved');

-------------------------------------------------------------------------------
-- Checks used by the tables below
-------------------------------------------------------------------------------

-- Each tag is a well-formed BCP 47 tag (the app canonicalises them first).
create function private.valid_language_tags(tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(tag ~ '^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$'), false)
  from unnest(tags) tag;
$$;

create function private.no_duplicates(items anyarray)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select cardinality(items) = (select count(distinct item) from unnest(items) item);
$$;

revoke execute on function private.valid_language_tags(text[]) from public;
revoke execute on function private.no_duplicates(anyarray) from public;
-- Check constraints run as the writing role.
grant execute on function private.valid_language_tags(text[]) to authenticated, service_role;
grant execute on function private.no_duplicates(anyarray) to authenticated, service_role;

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  audience text not null check (char_length(btrim(audience)) between 1 and 500),
  objective public.campaign_objective not null,
  objective_details text check (objective_details is null or char_length(objective_details) <= 500),
  -- BCP 47 tags; the first is drafted first, the rest are written natively from it.
  languages text[] not null check (
    cardinality(languages) between 1 and 5
    and array_position(languages, null) is null
    and private.valid_language_tags(languages)
    and private.no_duplicates(languages)
  ),
  channels public.channel[] not null check (
    cardinality(channels) between 1 and 4
    and array_position(channels, null) is null
    and private.no_duplicates(channels)
  ),
  desired_action public.desired_action not null,
  target_url text check (target_url is null or (target_url ~ '^https?://' and char_length(target_url) <= 2048)),
  key_message text check (key_message is null or char_length(key_message) <= 500),
  status public.campaign_status not null default 'draft',
  error_code text,
  error_params jsonb not null default '{}'::jsonb,
  -- What generation used: fact ids, chunk ids and the missing required details.
  context jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create index campaigns_workspace_idx on public.campaigns (workspace_id, created_at desc);

create table public.campaign_sources (
  campaign_id uuid not null,
  source_id uuid not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  primary key (campaign_id, source_id),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade,
  foreign key (workspace_id, source_id) references public.sources (workspace_id, id) on delete cascade
);

create table public.briefs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid not null,
  version int not null default 1 check (version >= 1),
  content jsonb not null,
  created_at timestamptz not null default now(),
  unique (campaign_id, version),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade
);

create table public.post_variants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid not null,
  channel public.channel not null,
  language text not null,
  format public.post_format not null default 'single',
  status public.post_status not null default 'draft',
  headline text not null default '',
  caption text not null default '',
  cta text not null default '',
  link text,
  hashtags text[] not null default '{}',
  slides jsonb not null default '[]'::jsonb,
  claims jsonb not null default '[]'::jsonb,
  template_key text,
  asset_id uuid,
  -- Set once the copy has been checked; cleared when the copy changes.
  checked_at timestamptz,
  -- The one automatic shortening has been tried.
  shortened boolean not null default false,
  -- A rewrite is queued.
  busy boolean not null default false,
  approved_version_id uuid,
  reviewer_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, channel, language),
  unique (workspace_id, id),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade,
  foreign key (asset_id) references public.assets (id) on delete set null
);

create index post_variants_campaign_idx on public.post_variants (campaign_id);

create table public.flags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  campaign_id uuid not null,
  post_variant_id uuid not null,
  kind public.flag_kind not null,
  -- missing_fact: the required detail (promo_end_date, link, ...);
  -- unverified_claim: the claim as written; over_limit: the part too long.
  field text not null check (char_length(field) between 1 and 500),
  -- Numbers for the message, such as {"length": 2450, "max": 2200}.
  detail jsonb not null default '{}'::jsonb,
  status public.flag_status not null default 'open',
  resolution_value text check (resolution_value is null or char_length(resolution_value) <= 500),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, campaign_id) references public.campaigns (workspace_id, id) on delete cascade,
  foreign key (workspace_id, post_variant_id) references public.post_variants (workspace_id, id) on delete cascade
);

create index flags_post_idx on public.flags (post_variant_id, status);
create index flags_campaign_idx on public.flags (campaign_id, status);

-- Facts a person confirms while resolving a flag belong to that campaign; they
-- have no source and are never used by another campaign.
alter table public.facts
  alter column source_id drop not null,
  add column campaign_id uuid,
  add column created_by uuid references auth.users (id) on delete set null,
  add constraint facts_campaign_fkey foreign key (campaign_id) references public.campaigns (id) on delete cascade,
  add constraint facts_have_an_origin check (source_id is not null or campaign_id is not null);

create table public.rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (user_id, action, window_start)
);

create trigger campaigns_touch before update on public.campaigns
  for each row execute function private.touch_updated_at();
create trigger post_variants_touch before update on public.post_variants
  for each row execute function private.touch_updated_at();

-------------------------------------------------------------------------------
-- Row-level security: members read; nobody writes directly
-------------------------------------------------------------------------------

alter table public.campaigns enable row level security;
alter table public.campaign_sources enable row level security;
alter table public.briefs enable row level security;
alter table public.post_variants enable row level security;
alter table public.flags enable row level security;
alter table public.rate_limits enable row level security;

create policy campaigns_select on public.campaigns for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy campaign_sources_select on public.campaign_sources for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy briefs_select on public.briefs for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy post_variants_select on public.post_variants for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy flags_select on public.flags for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.campaigns, public.campaign_sources, public.briefs, public.post_variants, public.flags
  to authenticated;
grant select, insert, update, delete on
  public.campaigns, public.campaign_sources, public.briefs, public.post_variants, public.flags, public.rate_limits
  to service_role;

-------------------------------------------------------------------------------
-- Rate limits
-------------------------------------------------------------------------------

-- Counts one use of `limited_action` by the signed-in user in the current
-- window and refuses once there have been more than `max_count`.
create function private.take_rate_limit(limited_action text, max_count int, per interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  used int;
begin
  insert into public.rate_limits (user_id, action, window_start, count)
  values (uid, limited_action, date_bin(per, now(), timestamptz '2000-01-01'), 1)
  on conflict (user_id, action, window_start) do update set count = public.rate_limits.count + 1
  returning count into used;
  if used > max_count then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
end;
$$;

revoke execute on function private.take_rate_limit(text, int, interval) from public;

select cron.schedule(
  'rate-limits-cleanup',
  '17 4 * * *',
  $$ delete from public.rate_limits where window_start < now() - interval '2 days' $$
);

-- Uploads are limited too: 300 an hour per person.
create or replace function public.create_file_source(
  ws uuid, source_role public.source_role, file_name text, file_mime text, file_size bigint
)
returns table (source_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  new_id uuid := gen_random_uuid();
  path text;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('upload', 300, interval '1 hour');
  -- Serialises uploads within a workspace so two cannot both squeeze in.
  perform 1 from public.workspaces w where w.id = ws for update;
  if private.storage_used(ws) + greatest(file_size, 0) > private.storage_limit() then
    raise exception 'quota_exceeded' using errcode = 'P0001';
  end if;

  path := ws::text || '/' || new_id::text || '/' || private.storage_name(file_name);
  insert into public.sources (id, workspace_id, kind, role, title, mime, storage_path, size_bytes, status, created_by)
  values (new_id, ws, 'file', source_role, left(btrim(file_name), 300), file_mime, path, file_size, 'uploading', uid);

  return query select new_id, path;
end;
$$;

-------------------------------------------------------------------------------
-- Creating a campaign
-------------------------------------------------------------------------------

create function public.create_campaign(
  ws uuid,
  campaign_name text,
  campaign_audience text,
  campaign_objective public.campaign_objective,
  campaign_objective_details text,
  campaign_languages text[],
  campaign_channels public.channel[],
  campaign_action public.desired_action,
  campaign_link text,
  campaign_message text,
  source_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  new_id uuid;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');

  -- Only the workspace's own fact sources that are ready.
  if cardinality(coalesce(source_ids, '{}')) > 50
    or exists (
      select 1 from unnest(coalesce(source_ids, '{}')) as chosen(id)
      where not exists (
        select 1 from public.sources s
        where s.id = chosen.id and s.workspace_id = ws and s.role = 'fact_source' and s.status = 'ready'
      )
    ) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;

  insert into public.campaigns (
    workspace_id, name, audience, objective, objective_details, languages, channels,
    desired_action, target_url, key_message, status, created_by
  ) values (
    ws, btrim(campaign_name), btrim(campaign_audience), campaign_objective, nullif(btrim(campaign_objective_details), ''),
    campaign_languages, campaign_channels, campaign_action, nullif(btrim(campaign_link), ''),
    nullif(btrim(campaign_message), ''), 'generating', uid
  ) returning id into new_id;

  insert into public.campaign_sources (campaign_id, source_id, workspace_id)
  select new_id, chosen.id, ws from (select distinct unnest(coalesce(source_ids, '{}')) as id) chosen;

  perform private.enqueue_job(ws, 'generate_campaign', jsonb_build_object('campaign_id', new_id),
    'generate_campaign:' || new_id::text);
  return new_id;
end;
$$;

-- Starts a failed or waiting campaign again from the beginning.
create function public.retry_campaign(campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.campaigns;
begin
  perform private.current_user_id();
  select * into row from public.campaigns c where c.id = campaign;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('failed', 'needs_model') then
    return;
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');
  update public.campaigns c set status = 'generating', error_code = null, error_params = '{}' where c.id = campaign;
  perform private.enqueue_job(row.workspace_id, 'generate_campaign', jsonb_build_object('campaign_id', campaign),
    'generate_campaign:' || campaign::text);
end;
$$;

-------------------------------------------------------------------------------
-- Working on posts
-------------------------------------------------------------------------------

-- Asks for one post to be written again, to an instruction such as "shorter,
-- more formal". Only for posts not yet submitted for review.
create function public.rewrite_post(post uuid, instruction text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  if char_length(coalesce(instruction, '')) > 300 then
    raise exception 'invalid_instruction' using errcode = '22023';
  end if;
  perform private.take_rate_limit('regenerate', 60, interval '1 hour');
  update public.post_variants p set busy = true where p.id = post;
  perform private.enqueue_job(row.workspace_id, 'rewrite_post',
    jsonb_build_object('post_id', post, 'campaign_id', row.campaign_id, 'instruction', coalesce(btrim(instruction), '')),
    'rewrite_post:' || post::text);
end;
$$;

-- Supplies a missing detail. `post_texts` maps each affected post's id to the
-- value as written in that post's language (formatted by the app), which
-- replaces the {{confirm:<field>}} placeholder there. Every open flag for the
-- same detail in the campaign is resolved together. With `save_fact`, the
-- value is kept as a confirmed fact of this campaign.
create function public.resolve_missing_fact(
  flag uuid,
  post_texts jsonb,
  fact_value_text text,
  fact_value_number numeric,
  fact_currency text,
  fact_value_date date,
  save_fact boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.flags;
  campaign_row public.campaigns;
  affected record;
  token text;
  written text;
begin
  select * into target from public.flags f where f.id = flag;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.kind <> 'missing_fact' or target.status <> 'open' then
    raise exception 'flag_closed' using errcode = '22023';
  end if;
  select * into campaign_row from public.campaigns c where c.id = target.campaign_id;
  token := '{{confirm:' || target.field || '}}';

  for affected in
    select f.id as flag_id, p.id as post_id, p.status
    from public.flags f join public.post_variants p on p.id = f.post_variant_id
    where f.campaign_id = target.campaign_id and f.kind = 'missing_fact' and f.field = target.field and f.status = 'open'
  loop
    written := btrim(post_texts ->> affected.post_id::text);
    if written is null or written = '' or char_length(written) > 300 or position('{{' in written) > 0 then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    if affected.status not in ('draft', 'changes_requested') then
      raise exception 'post_locked' using errcode = '22023';
    end if;
    update public.post_variants p set
      headline = replace(p.headline, token, written),
      caption = replace(p.caption, token, written),
      cta = replace(p.cta, token, written),
      slides = coalesce((
        select jsonb_agg(
          case when jsonb_typeof(s) = 'object' then
            s || jsonb_build_object('headline', replace(coalesce(s ->> 'headline', ''), token, written))
              || case when s ? 'body' then jsonb_build_object('body', replace(s ->> 'body', token, written)) else '{}'::jsonb end
          else s end
          order by n)
        from jsonb_array_elements(p.slides) with ordinality as e(s, n)
      ), '[]'::jsonb),
      checked_at = null
    where p.id = affected.post_id;
    update public.flags f set status = 'resolved', resolution_value = written, resolved_by = uid, resolved_at = now()
    where f.id = affected.flag_id;
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', affected.post_id, 'campaign_id', target.campaign_id),
      'check_post:' || affected.post_id::text);
  end loop;

  if save_fact and target.field <> 'link' then
    if char_length(coalesce(btrim(fact_value_text), '')) not between 1 and 500 then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    insert into public.facts (
      workspace_id, campaign_id, source_id, subject, attribute, value_text, value_number, currency, value_date,
      confidence, status, created_by
    ) values (
      target.workspace_id, target.campaign_id, null, left(campaign_row.name, 300), target.field::public.fact_attribute,
      btrim(fact_value_text), fact_value_number, upper(nullif(btrim(fact_currency), '')), fact_value_date,
      1, 'confirmed', uid
    );
  end if;
end;
$$;

-- Marks an unverified claim as checked by a person.
create function public.resolve_flag(flag uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.flags;
begin
  select * into target from public.flags f where f.id = flag;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.kind <> 'unverified_claim' then
    raise exception 'flag_not_closable' using errcode = '22023';
  end if;
  update public.flags f set status = 'resolved', resolved_by = uid, resolved_at = now()
  where f.id = flag and f.status = 'open';
end;
$$;

revoke execute on function public.create_campaign(uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[]) from public, anon;
revoke execute on function public.retry_campaign(uuid) from public, anon;
revoke execute on function public.rewrite_post(uuid, text) from public, anon;
revoke execute on function public.resolve_missing_fact(uuid, jsonb, text, numeric, text, date, boolean) from public, anon;
revoke execute on function public.resolve_flag(uuid) from public, anon;
grant execute on function public.create_campaign(uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[]) to authenticated;
grant execute on function public.retry_campaign(uuid) to authenticated;
grant execute on function public.rewrite_post(uuid, text) to authenticated;
grant execute on function public.resolve_missing_fact(uuid, jsonb, text, numeric, text, date, boolean) to authenticated;
grant execute on function public.resolve_flag(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Retrieval, for the job runner
-------------------------------------------------------------------------------

-- The chunks of the campaign's sources closest to the query.
create function public.match_campaign_chunks(campaign uuid, query extensions.vector(768), k int)
returns table (id uuid, source_id uuid, ordinal int, page int, content text, distance float8)
language sql
stable
set search_path = ''
as $$
  select c.id, c.source_id, c.ordinal, c.page, c.content, (c.embedding operator(extensions.<=>) query)::float8
  from public.source_chunks c
  where c.source_id in (select cs.source_id from public.campaign_sources cs where cs.campaign_id = campaign)
    and c.embedding is not null
  order by c.embedding operator(extensions.<=>) query
  limit greatest(1, least(k, 50));
$$;

-- The facts a campaign may use: its sources' facts that were not rejected,
-- closest to the query first, plus every price, discount and promotion date
-- for the subjects among them, plus the facts people confirmed for this
-- campaign.
create function public.campaign_facts(campaign uuid, query extensions.vector(768), k int)
returns table (
  id uuid, source_id uuid, subject text, attribute public.fact_attribute, value_text text, value_number numeric,
  currency text, value_date date, status public.fact_status, page int, distance float8
)
language sql
stable
set search_path = ''
as $$
  with usable as (
    select f.*, (ch.embedding operator(extensions.<=>) query)::float8 as distance
    from public.facts f
    left join public.source_chunks ch on ch.id = f.chunk_id
    where f.source_id in (select cs.source_id from public.campaign_sources cs where cs.campaign_id = campaign)
      and f.status <> 'rejected'
  ),
  ranked as (
    select * from usable order by distance nulls last, created_at limit greatest(1, least(k, 200))
  ),
  related as (
    select * from usable u
    where u.attribute in ('price', 'discount', 'promo_start_date', 'promo_end_date')
      and u.subject in (select r.subject from ranked r)
  ),
  manual as (
    select f.*, null::float8 as distance from public.facts f
    where f.campaign_id = campaign and f.status = 'confirmed'
  ),
  chosen as (
    select * from ranked union select * from related union select * from manual
  )
  select distinct on (c.id) c.id, c.source_id, c.subject, c.attribute, c.value_text, c.value_number, c.currency,
    c.value_date, c.status, c.page, c.distance
  from chosen c
  order by c.id;
$$;

revoke execute on function public.match_campaign_chunks(uuid, extensions.vector, int) from public, anon, authenticated;
revoke execute on function public.campaign_facts(uuid, extensions.vector, int) from public, anon, authenticated;
grant execute on function public.match_campaign_chunks(uuid, extensions.vector, int) to service_role;
grant execute on function public.campaign_facts(uuid, extensions.vector, int) to service_role;

-------------------------------------------------------------------------------
-- Crashed jobs: a campaign or post job that ran out of attempts fails its
-- campaign and frees its post, like a source's.
-------------------------------------------------------------------------------

create or replace function public.claim_jobs(batch int)
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  ignored bigint;
begin
  with exhausted as (
    update public.jobs j
    set status = 'failed', locked_at = null, finished_at = now(),
        last_error = 'The runner stopped before the last attempt finished'
    where j.status = 'running'
      and j.locked_at < now() - interval '10 minutes'
      and j.attempts >= j.max_attempts
    returning j.workspace_id, j.payload
  ),
  failed_sources as (
    update public.sources s
    set status = 'failed', error = 'Processing failed. Try again later.', error_code = 'failed', error_params = '{}'
    from exhausted e
    where s.id::text = e.payload ->> 'source_id' and s.workspace_id = e.workspace_id
    returning 1
  ),
  freed_posts as (
    update public.post_variants p
    set busy = false
    from exhausted e
    where p.id::text = e.payload ->> 'post_id' and p.workspace_id = e.workspace_id
    returning 1
  ),
  failed_campaigns as (
    update public.campaigns c
    set status = 'failed', error_code = 'failed', error_params = '{}'
    from exhausted e
    where c.id::text = e.payload ->> 'campaign_id' and c.workspace_id = e.workspace_id
      and c.status in ('generating', 'needs_model')
    returning 1
  )
  select count(*) into ignored from exhausted;

  return query
  update public.jobs j
  set status = 'running', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select q.id from public.jobs q
    where (q.status = 'queued' and q.run_at <= now())
       or (q.status = 'running' and q.locked_at < now() - interval '10 minutes' and q.attempts < q.max_attempts)
    order by q.run_at
    limit greatest(1, least(batch, 20))
    for update skip locked
  )
  returning j.*;
end;
$$;

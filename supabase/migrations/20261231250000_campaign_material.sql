-- Each campaign owns its own material, so campaigns stop leaking into each
-- other. A file is one of three things, decided by where it was uploaded:
-- - a business file (the Library, "About your business"): every new campaign
--   uses it; campaign_id is null and it is not waiting;
-- - a campaign's own file (dropped in the new-campaign form): only that
--   campaign uses it; campaign_id is set;
-- - a file waiting for its campaign: dropped in the form before the campaign
--   exists (pending_campaign). create_campaign attaches it; one nobody
--   attached within a day is swept away.
-- Every existing source stays a business file, and existing campaigns keep
-- their campaign_sources rows unchanged.

-------------------------------------------------------------------------------
-- Columns
-------------------------------------------------------------------------------

alter table public.sources
  add column campaign_id uuid,
  add column pending_campaign boolean not null default false,
  -- Set when a person said a Library file that looks like a one-time offer is a business file after all.
  add column offer_hint_dismissed boolean not null default false,
  -- A campaign's files go with it.
  add constraint sources_campaign_fkey foreign key (workspace_id, campaign_id)
    references public.campaigns (workspace_id, id) on delete cascade,
  add constraint sources_one_owner check (not (pending_campaign and campaign_id is not null));

alter table public.sources
  add column business boolean generated always as (campaign_id is null and not pending_campaign) stored;

create index sources_campaign_idx on public.sources (campaign_id) where campaign_id is not null;

-- The same file once per place: once among the business files, once in each
-- campaign, once among each person's files waiting for their campaign. So a
-- flyer can be one campaign's and, again, another's; and a colleague's file
-- waiting for their campaign never blocks yours.
drop index public.sources_one_per_hash_idx;
create unique index sources_one_per_hash_idx on public.sources (
  workspace_id, sha256,
  coalesce(campaign_id::text, case when pending_campaign then 'waiting:' || created_by::text else 'business' end)
) where sha256 is not null and status <> 'failed';
create index sources_pending_idx on public.sources (workspace_id, created_by) where pending_campaign;

-------------------------------------------------------------------------------
-- Uploading a campaign's file
-------------------------------------------------------------------------------

-- As before, with `for_campaign`: the file waits for the campaign being
-- created and is never a business file.
drop function public.create_file_source(uuid, public.source_role, text, text, bigint);

create function public.create_file_source(
  ws uuid, source_role public.source_role, file_name text, file_mime text, file_size bigint, for_campaign boolean default false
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
  insert into public.sources (id, workspace_id, kind, role, title, mime, storage_path, size_bytes, status, created_by, pending_campaign)
  values (new_id, ws, 'file', source_role, left(btrim(file_name), 300), file_mime, path, file_size, 'uploading', uid,
    coalesce(for_campaign, false));

  return query select new_id, path;
end;
$$;

revoke execute on function public.create_file_source(uuid, public.source_role, text, text, bigint, boolean) from public, anon;
grant execute on function public.create_file_source(uuid, public.source_role, text, text, bigint, boolean) to authenticated;

-- Files dropped in a form that was never sent are removed after a day. The
-- job runner removes the stored bytes nothing points to any more.
select cron.schedule(
  'pending-campaign-files',
  '41 * * * *',
  $$ delete from public.sources where pending_campaign and created_at < now() - interval '1 day' $$
);

-------------------------------------------------------------------------------
-- Creating a campaign
-------------------------------------------------------------------------------

-- What a campaign reads is still campaign_sources (campaign_facts and
-- match_campaign_chunks are unchanged). New here:
-- - with no source_ids, it uses the ready business fact sources (the newest 100);
-- - its own files must have been read (files_reading otherwise);
-- - source_ids may only name business files, never another campaign's;
-- - campaign_files: the person's own files waiting for this campaign; they
--   become this campaign's and it uses them;
-- - campaign_offer: the offer as the person typed it, kept as a confirmed
--   detail of this campaign alone.
drop function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid, uuid[], text[]
);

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
  source_ids uuid[] default null,
  campaign_content_type public.content_type default null,
  campaign_tone public.content_tone default null,
  recommendation uuid default null,
  excluded_facts uuid[] default '{}',
  excluded_attrs text[] default '{}',
  campaign_files uuid[] default '{}',
  campaign_offer text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  new_id uuid;
  offer text := nullif(btrim(coalesce(campaign_offer, '')), '');
  own uuid[];
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');

  -- Only the workspace's own business fact sources that are ready.
  if cardinality(coalesce(source_ids, '{}')) > 50
    or exists (
      select 1 from unnest(coalesce(source_ids, '{}')) as chosen(id)
      where not exists (
        select 1 from public.sources s
        where s.id = chosen.id and s.workspace_id = ws and s.role = 'fact_source' and s.status = 'ready' and s.business
      )
    ) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;
  -- Only files this person dropped for a campaign that none has taken yet.
  if cardinality(coalesce(campaign_files, '{}')) > 20
    or exists (
      select 1 from unnest(coalesce(campaign_files, '{}')) as chosen(id)
      where not exists (
        select 1 from public.sources s
        where s.id = chosen.id and s.workspace_id = ws and s.pending_campaign and s.created_by = uid
      )
    ) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;
  -- Its files are read first: a campaign written before them would leave them out.
  if exists (
    select 1 from public.sources s
    where s.id = any (coalesce(campaign_files, '{}')) and s.status in ('uploading', 'pending', 'processing', 'needs_model')
  ) then
    raise exception 'files_reading' using errcode = '22023';
  end if;
  if char_length(coalesce(offer, '')) > 500 then
    raise exception 'invalid_offer' using errcode = '22023';
  end if;
  -- Only one of this workspace's own recommendations.
  if recommendation is not null
    and not exists (select 1 from public.recommendations r where r.id = recommendation and r.workspace_id = ws) then
    raise exception 'invalid_recommendation' using errcode = '22023';
  end if;
  -- Left-out facts must be the workspace's own.
  if exists (
    select 1 from unnest(coalesce(excluded_facts, '{}')) as left_out(id)
    where not exists (select 1 from public.facts f where f.id = left_out.id and f.workspace_id = ws)
  ) then
    raise exception 'invalid_facts' using errcode = '22023';
  end if;

  insert into public.campaigns (
    workspace_id, name, audience, objective, objective_details, languages, channels,
    desired_action, target_url, key_message, content_type, tone, recommendation_id, status, stage, created_by,
    excluded_fact_ids, excluded_attributes
  ) values (
    ws, btrim(campaign_name), btrim(campaign_audience), campaign_objective, nullif(btrim(campaign_objective_details), ''),
    campaign_languages, campaign_channels, campaign_action, nullif(btrim(campaign_link), ''),
    nullif(btrim(campaign_message), ''), campaign_content_type, campaign_tone, recommendation, 'generating', 'writing', uid,
    coalesce((select array_agg(distinct id) from unnest(excluded_facts) as left_out(id)), '{}'),
    coalesce((select array_agg(distinct a) from unnest(excluded_attrs) as left_out(a)), '{}')
  ) returning id into new_id;

  -- The files dropped for it become its own.
  with taken as (
    update public.sources s set campaign_id = new_id, pending_campaign = false
    where s.id = any (coalesce(campaign_files, '{}')) and s.workspace_id = ws and s.pending_campaign
    returning s.id, s.role, s.status
  )
  select coalesce(array_agg(t.id), '{}') into own from taken t where t.role = 'fact_source' and t.status <> 'failed';
  -- Another campaign took one of them in the meantime (the same form sent twice): nothing is created.
  if (select count(*) from public.sources s where s.id = any (coalesce(campaign_files, '{}')) and s.campaign_id = new_id)
    < (select count(distinct f) from unnest(coalesce(campaign_files, '{}')) as f) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;

  insert into public.campaign_sources (campaign_id, source_id, workspace_id)
  select new_id, chosen.id, ws from (
    select distinct id from (
      select unnest(source_ids) as id where source_ids is not null
      union all
      -- The newest 100: the writer's lists of sources stay a size every request carries.
      select b.id from (
        select s.id from public.sources s
        where source_ids is null and s.workspace_id = ws and s.role = 'fact_source' and s.status = 'ready' and s.business
        order by s.created_at desc
        limit 100
      ) b
      union all
      select unnest(own)
    ) every_source
  ) chosen;

  if offer is not null then
    insert into public.facts (
      workspace_id, campaign_id, source_id, subject, attribute, value_text, confidence, status, created_by
    ) values (ws, new_id, null, left(btrim(campaign_name), 300), 'other', offer, 1, 'confirmed', uid);
  end if;

  -- Its own files are checked against each other now that they are one campaign's.
  if cardinality(own) > 0 then
    perform private.enqueue_job(ws, 'crosscheck_facts', jsonb_build_object('scope', 'conflicts'),
      'crosscheck_facts:conflicts:' || ws::text);
  end if;
  perform private.enqueue_job(ws, 'generate_campaign', jsonb_build_object('campaign_id', new_id),
    'generate_campaign:' || new_id::text);
  return new_id;
end;
$$;

revoke execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid, uuid[], text[], uuid[], text
) from public, anon;
grant execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid, uuid[], text[], uuid[], text
) to authenticated;

-- The form's suggestion reads business files and the person's own files
-- waiting for this campaign, never another campaign's.
create or replace function public.request_campaign_suggestion(ws uuid, source_ids uuid[])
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
  perform private.take_rate_limit('suggest_campaign', 60, interval '1 hour');
  if cardinality(coalesce(source_ids, '{}')) not between 1 and 50
    or exists (
      select 1 from unnest(source_ids) as chosen(id)
      where not exists (
        select 1 from public.sources s
        where s.id = chosen.id and s.workspace_id = ws and s.role = 'fact_source' and s.status = 'ready'
          and (s.business or (s.pending_campaign and s.created_by = uid))
      )
    ) then
    raise exception 'invalid_sources' using errcode = '22023';
  end if;
  insert into public.campaign_suggestions (workspace_id, created_by, source_ids)
  values (ws, uid, (select array_agg(distinct id) from unnest(source_ids) as chosen(id)))
  returning id into new_id;
  perform private.enqueue_job(ws, 'suggest_campaign', jsonb_build_object('suggestion_id', new_id), 'suggest_campaign:' || new_id::text);
  return new_id;
end;
$$;

-------------------------------------------------------------------------------
-- Photos a campaign may use
-------------------------------------------------------------------------------

-- The workspace's images that are not from another campaign's files or from
-- files still waiting for theirs: business photos, this campaign's own, and
-- images with no file (made by the app; the caller filters those further).
-- For the job runner only, like campaign_facts. It returns its own columns
-- rather than `setof public.assets`, which the API would read as the assets
-- table itself and then fail to order.
create function public.campaign_assets(campaign uuid)
returns table (
  id uuid, workspace_id uuid, source_id uuid, kind public.asset_kind, description text, tags jsonb, created_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select a.id, a.workspace_id, a.source_id, a.kind, a.description, a.tags, a.created_at
  from public.assets a
  join public.campaigns c on c.id = campaign and c.workspace_id = a.workspace_id
  left join public.sources s on s.id = a.source_id
  where a.source_id is null or s.business or s.campaign_id = campaign;
$$;

revoke execute on function public.campaign_assets(uuid) from public, anon, authenticated;
grant execute on function public.campaign_assets(uuid) to service_role;

-- The images people pick from (the Library's Images tab, a graphic's "Change
-- photo") follow the same rule: business images and images with no file,
-- plus, for one campaign, its own. Never another campaign's, nor files still
-- waiting for a campaign.
drop function public.search_assets(uuid, text, public.asset_kind, int, int);
drop function public.count_assets(uuid, text, public.asset_kind);

create function public.search_assets(
  ws uuid, query text default '', only_kind public.asset_kind default null,
  page_size int default 24, page_offset int default 0, for_campaign uuid default null
)
returns table (
  id uuid, source_id uuid, bucket text, storage_path text, kind public.asset_kind, mime text,
  width int, height int, description text, description_edited boolean, created_at timestamptz,
  source_title text, source_url text, source_status public.source_status
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.source_id, a.bucket, a.storage_path, a.kind, a.mime, a.width, a.height,
    a.description, a.description_edited, a.created_at, s.title, s.url, s.status
  from public.assets a
  left join public.sources s on s.id = a.source_id
  where a.workspace_id = ws
    and (a.source_id is null or s.business or (for_campaign is not null and s.campaign_id = for_campaign))
    and (only_kind is null or a.kind = only_kind)
    and private.asset_matches(a.description, s.title, s.url, query)
  order by a.created_at desc, a.id
  limit greatest(1, least(page_size, 100))
  offset greatest(page_offset, 0);
$$;

create function public.count_assets(
  ws uuid, query text default '', only_kind public.asset_kind default null, for_campaign uuid default null
)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)
  from public.assets a
  left join public.sources s on s.id = a.source_id
  where a.workspace_id = ws
    and (a.source_id is null or s.business or (for_campaign is not null and s.campaign_id = for_campaign))
    and (only_kind is null or a.kind = only_kind)
    and private.asset_matches(a.description, s.title, s.url, query);
$$;

revoke execute on function public.search_assets(uuid, text, public.asset_kind, int, int, uuid) from public, anon;
revoke execute on function public.count_assets(uuid, text, public.asset_kind, uuid) from public, anon;
grant execute on function public.search_assets(uuid, text, public.asset_kind, int, int, uuid) to authenticated;
grant execute on function public.count_assets(uuid, text, public.asset_kind, uuid) to authenticated;

-- The brand logo is a business file: never one campaign's, nor a file waiting
-- for its campaign (which is swept away after a day).
create or replace function private.check_brand_logo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.logo_source_id is not null and not exists (
    select 1 from public.sources s
    where s.id = new.logo_source_id
      and s.workspace_id = new.workspace_id
      and s.kind = 'file'
      and s.mime in ('image/png', 'image/jpeg', 'image/webp')
      and s.business
  ) then
    raise exception 'logo_not_image' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.check_brand_logo() from public;

-------------------------------------------------------------------------------
-- "This looks like a one-time offer"
-------------------------------------------------------------------------------

-- A person keeps a Library file that looks like a one-time offer as a business file.
create function public.dismiss_offer_hint(source uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.sources;
begin
  perform private.current_user_id();
  select * into row from public.sources s where s.id = source;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.sources s set offer_hint_dismissed = true where s.id = source;
end;
$$;

revoke execute on function public.dismiss_offer_hint(uuid) from public, anon;
grant execute on function public.dismiss_offer_hint(uuid) to authenticated;

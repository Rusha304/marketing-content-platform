-- Fixes from the M4 review: jobs queued again while running, posts waiting
-- for AI or failed, supplying and dropping details safely, Retry that keeps
-- work, and rate limits on every way to add material.

-------------------------------------------------------------------------------
-- A job queued again while it runs runs once more afterwards
-------------------------------------------------------------------------------

-- Before, queuing a job that was running was dropped, so newer work (a post's
-- new copy, say) could go unchecked.
alter table public.jobs add column rerun boolean not null default false;

create or replace function private.enqueue_job(
  ws uuid, job public.job_type, job_payload jsonb, key text, at timestamptz default now()
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.jobs (workspace_id, type, payload, dedupe_key, run_at)
  values (ws, job, job_payload, key, at)
  on conflict (dedupe_key) do update
    set payload = excluded.payload,
        -- Running: run once more when this run ends.
        rerun = public.jobs.status = 'running',
        status = case when public.jobs.status = 'running' then 'running'::public.job_status else 'queued'::public.job_status end,
        -- A job still waiting (for an AI model, say) keeps its attempts but
        -- runs at the earlier of the two times.
        run_at = case
          when public.jobs.status = 'queued' then least(public.jobs.run_at, excluded.run_at)
          when public.jobs.status = 'running' then public.jobs.run_at
          else excluded.run_at end,
        attempts = case when public.jobs.status in ('queued', 'running') then public.jobs.attempts else 0 end,
        locked_at = case when public.jobs.status = 'running' then public.jobs.locked_at else null end,
        last_error = case when public.jobs.status = 'running' then public.jobs.last_error else null end,
        finished_at = case when public.jobs.status = 'running' then public.jobs.finished_at else null end;
$$;

-- Marks a job done, or queues it again at once when it was asked for again
-- while it ran.
create function public.finish_job(job uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.jobs j set
    status = case when j.rerun then 'queued'::public.job_status else 'done'::public.job_status end,
    attempts = case when j.rerun then 0 else j.attempts end,
    run_at = case when j.rerun then now() else j.run_at end,
    finished_at = case when j.rerun then null else now() end,
    locked_at = null, last_error = null, rerun = false
  where j.id = job;
$$;

-- When a failed job was asked for again while it ran, queues it again and
-- returns true: the new request may well succeed.
create function public.requeue_if_rerun(job uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with requeued as (
    update public.jobs j set status = 'queued', attempts = 0, run_at = now(), locked_at = null, rerun = false
    where j.id = job and j.rerun
    returning 1
  )
  select exists (select 1 from requeued);
$$;

revoke execute on function public.finish_job(uuid) from public, anon, authenticated;
revoke execute on function public.requeue_if_rerun(uuid) from public, anon, authenticated;
grant execute on function public.finish_job(uuid) to service_role;
grant execute on function public.requeue_if_rerun(uuid) to service_role;

-------------------------------------------------------------------------------
-- Posts show when their rewrite waits for AI or fails
-------------------------------------------------------------------------------

alter table public.post_variants
  add column waiting_for_model boolean not null default false,
  add column error_code text;

-- A crashed post job frees its post with a reason.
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
    set status = 'failed', locked_at = null, finished_at = now(), rerun = false,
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
    set busy = false, waiting_for_model = false, error_code = 'failed'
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

-------------------------------------------------------------------------------
-- Supplying a missing detail
-------------------------------------------------------------------------------

-- Now writes the value only where a post has the placeholder, resolving only
-- those posts' flags (a post with no place for it keeps its flag, for a
-- rewrite to place it), refuses posts being rewritten, and returns how many
-- posts it changed. Saving the fact still makes the detail known to every
-- post of the campaign; their checks run again.
drop function public.resolve_missing_fact(uuid, jsonb, text, numeric, text, date, boolean);

create function public.resolve_missing_fact(
  flag uuid,
  post_texts jsonb,
  fact_value_text text,
  fact_value_number numeric,
  fact_currency text,
  fact_value_date date,
  save_fact boolean
)
returns int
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
  changed int := 0;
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
    select f.id as flag_id, p.id as post_id, p.status, p.busy,
      position(token in p.headline || ' ' || p.caption || ' ' || p.cta || ' ' || p.slides::text) > 0 as has_token
    from public.flags f join public.post_variants p on p.id = f.post_variant_id
    where f.campaign_id = target.campaign_id and f.kind = 'missing_fact' and f.field = target.field and f.status = 'open'
  loop
    if affected.busy then
      raise exception 'post_busy' using errcode = '22023';
    end if;
    if affected.status not in ('draft', 'changes_requested') then
      raise exception 'post_locked' using errcode = '22023';
    end if;
    continue when not affected.has_token;
    written := btrim(post_texts ->> affected.post_id::text);
    if written is null or written = '' or char_length(written) > 300 or position('{{' in written) > 0 then
      raise exception 'invalid_value' using errcode = '22023';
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
    changed := changed + 1;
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
  elsif changed = 0 then
    -- Nothing to write the value into and nothing saved: refuse rather than
    -- pretend the detail was supplied.
    raise exception 'no_placeholder' using errcode = '22023';
  end if;

  -- Every post of the campaign is checked again: a saved fact can settle
  -- flags on posts that had no placeholder.
  for affected in select p.id from public.post_variants p where p.campaign_id = target.campaign_id loop
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', affected.id, 'campaign_id', target.campaign_id),
      'check_post:' || affected.id::text);
  end loop;
  return changed;
end;
$$;

revoke execute on function public.resolve_missing_fact(uuid, jsonb, text, numeric, text, date, boolean) from public, anon;
grant execute on function public.resolve_missing_fact(uuid, jsonb, text, numeric, text, date, boolean) to authenticated;

-- Stops using a detail someone confirmed for this campaign. Values supplied
-- for it no longer count, so its flags open again and the value left in the
-- copy is flagged as unbacked until someone rewrites or supplies it again.
create function public.stop_using_fact(fact uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.facts;
  post record;
begin
  perform private.current_user_id();
  select * into row from public.facts f where f.id = fact;
  if row.id is null or row.campaign_id is null
    or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.facts f set status = 'rejected' where f.id = fact;
  update public.flags f
  set status = 'open', resolution_value = null, resolved_by = null, resolved_at = null
  where f.campaign_id = row.campaign_id and f.kind = 'missing_fact' and f.field = row.attribute::text and f.status = 'resolved';
  for post in select p.id from public.post_variants p where p.campaign_id = row.campaign_id loop
    perform private.enqueue_job(row.workspace_id, 'check_post',
      jsonb_build_object('post_id', post.id, 'campaign_id', row.campaign_id), 'check_post:' || post.id::text);
  end loop;
end;
$$;

revoke execute on function public.stop_using_fact(uuid) from public, anon;
grant execute on function public.stop_using_fact(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Retry keeps work when the campaign was only waiting for AI
-------------------------------------------------------------------------------

create or replace function public.retry_campaign(campaign uuid)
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
  if row.status = 'needs_model' then
    -- Only the waiting steps run sooner; nothing written is thrown away.
    update public.jobs j set run_at = now()
    where j.workspace_id = row.workspace_id and j.status = 'queued' and j.payload ->> 'campaign_id' = campaign::text;
    return;
  end if;
  if row.status <> 'failed' then
    return;
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');
  update public.campaigns c set status = 'generating', error_code = null, error_params = '{}' where c.id = campaign;
  perform private.enqueue_job(row.workspace_id, 'generate_campaign', jsonb_build_object('campaign_id', campaign),
    'generate_campaign:' || campaign::text);
end;
$$;

-------------------------------------------------------------------------------
-- Every way to add material counts toward the upload limit
-------------------------------------------------------------------------------

create or replace function public.create_url_source(ws uuid, source_role public.source_role, source_url text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  existing uuid;
  new_id uuid;
begin
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('upload', 300, interval '1 hour');

  select s.id into existing from public.sources s
  where s.workspace_id = ws and s.kind = 'url' and s.url = source_url and s.status <> 'failed';
  if existing is not null then
    return existing;
  end if;

  insert into public.sources (workspace_id, kind, role, title, url, status, created_by)
  values (ws, 'url', source_role, left(source_url, 300), source_url, 'pending', uid)
  returning id into new_id;

  perform private.enqueue_job(ws, 'ingest_extract',
    jsonb_build_object('source_id', new_id), 'ingest_extract:' || new_id::text);
  return new_id;
end;
$$;

create or replace function public.retry_source(source uuid)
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
  if row.id is null
    or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('failed', 'needs_model') then
    return;
  end if;
  perform private.take_rate_limit('upload', 300, interval '1 hour');

  update public.sources s set status = 'pending', error = null where s.id = source;
  perform private.enqueue_job(row.workspace_id, 'ingest_extract',
    jsonb_build_object('source_id', source), 'ingest_extract:' || source::text);
end;
$$;

-------------------------------------------------------------------------------
-- Language tags: at most a language, a script or region and one more subtag
-------------------------------------------------------------------------------

create or replace function private.valid_language_tags(tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(tag ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$'), false)
  from unnest(tags) tag;
$$;

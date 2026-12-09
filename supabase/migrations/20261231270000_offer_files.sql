-- Confirmed details fill the posts, and old offers stay out of new campaigns.
--
-- 1. A detail confirmed for a campaign (supplied and saved, confirmed on the
--    Facts page, in the form's key details or by choosing a value in a
--    conflict) fills its {{confirm:...}} placeholder in every post that has
--    one, in every language. The filling itself is done by check_post (it
--    writes each language's own date and number format); here, supplying a
--    detail also fills the words written for the graphic, and a confirmed
--    fact re-checks every post still asking for the detail it gives.
-- 2. A Library file that looks like a one-time offer (a discount or promotion
--    dates among its facts, and nobody said it is a business file) is not
--    used by new campaigns unless chosen, and can be moved to a campaign.
-- Nothing here changes existing rows.

-------------------------------------------------------------------------------
-- Whether a Library file looks like a one-time offer
-------------------------------------------------------------------------------

-- The rule the Library shows its hint by (lib/library/queries.ts): a
-- discount or promotion dates among its facts that were not rejected, and
-- the hint was not dismissed ("Keep as a business file").
create function private.looks_like_offer(source uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.sources s
    where s.id = source and not s.offer_hint_dismissed
      and exists (
        select 1 from public.facts f
        where f.source_id = s.id
          and f.attribute in ('discount', 'promo_start_date', 'promo_end_date')
          and f.status <> 'rejected'
      )
  );
$$;

revoke execute on function private.looks_like_offer(uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- Supplying a detail fills the words written for the graphic too
-------------------------------------------------------------------------------

-- As before (20261206110000), plus post_variants.image_text: the words drawn
-- on a single image, which the checks read as part of the post. A post whose
-- placeholder was only there kept it, and its flag stayed open.
create or replace function public.resolve_missing_fact(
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
      position(token in p.headline || ' ' || p.caption || ' ' || p.cta || ' ' || p.slides::text || ' '
        || coalesce(p.image_text::text, '') || ' '
        || coalesce((select d.scene -> 'text' from public.designs d where d.post_variant_id = p.id)::text, '')) > 0 as has_token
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
      -- The words for the graphic: each string value, as written.
      image_text = case when jsonb_typeof(p.image_text) = 'object' then coalesce((
        select jsonb_object_agg(
          i.key,
          case when jsonb_typeof(i.value) = 'string' then to_jsonb(replace(i.value #>> '{}', token, written)) else i.value end)
        from jsonb_each(p.image_text) i
      ), '{}'::jsonb) else p.image_text end,
      checked_at = null
    where p.id = affected.post_id;
    -- Text typed into the post's graphic gets the value too.
    update public.designs d set
      scene = jsonb_set(d.scene, '{text}', coalesce((
        select jsonb_object_agg(t.key, replace(t.value, token, written))
        from jsonb_each_text(d.scene -> 'text') t
      ), '{}'::jsonb)),
      revision = d.revision + 1, updated_by = uid, updated_at = now()
    where d.post_variant_id = affected.post_id and position(token in coalesce(d.scene ->> 'text', '')) > 0;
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

  -- Every post of the campaign is checked again: a saved fact fills the
  -- placeholders of posts written since, and settles flags on posts that
  -- had no placeholder.
  for affected in select p.id from public.post_variants p where p.campaign_id = target.campaign_id loop
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', affected.id, 'campaign_id', target.campaign_id),
      'check_post:' || affected.id::text);
  end loop;
  return changed;
end;
$$;

-------------------------------------------------------------------------------
-- A confirmed fact reaches every post still asking for it
-------------------------------------------------------------------------------

-- As before (20261216100000), plus: when a fact is confirmed (or a confirmed
-- fact changes), every post that still asks for the detail it gives, in any
-- campaign that uses it (its source is one of the campaign's, or it was
-- confirmed for that campaign), is checked again. Before, only posts whose
-- flag named this very fact were. The check fills the placeholder only from
-- a detail confirmed for the campaign or from the facts the post waited for
-- (lib/jobs/handlers/confirmed.ts). And posts a fact's value was filled into
-- (their flag's detail.filled_from) are checked again when it is corrected,
-- rejected or deleted, even after a rewrite dropped the claim citing it.
create or replace function private.fact_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fact public.facts := coalesce(new, old);
  post record;
begin
  -- A workspace being deleted takes its facts with it; there is nothing to queue.
  if not exists (select 1 from public.workspaces w where w.id = fact.workspace_id) then
    return null;
  end if;
  if fact.source_id is not null then
    perform private.enqueue_job(fact.workspace_id, 'crosscheck_facts', jsonb_build_object('scope', 'conflicts'),
      'crosscheck_facts:conflicts:' || fact.workspace_id::text);
  end if;
  -- Checked again: posts whose missing detail waits for this fact, posts that ask for the detail a
  -- confirmed fact gives, and posts that cite it, which a rejection, a correction or a deletion may
  -- leave stating something nothing backs any more. Approved and later posts keep the version that
  -- was approved.
  for post in
    select distinct f.post_variant_id as id, f.campaign_id from public.flags f
    where f.workspace_id = fact.workspace_id and f.kind = 'missing_fact' and f.status = 'open'
      and f.detail -> 'facts' ? fact.id::text
    union
    select f.post_variant_id, f.campaign_id from public.flags f
    where f.workspace_id = fact.workspace_id and f.kind = 'missing_fact' and f.status = 'open'
      and f.field = fact.attribute::text
      and (
        f.campaign_id = fact.campaign_id
        or (fact.source_id is not null and exists (
          select 1 from public.campaign_sources cs where cs.campaign_id = f.campaign_id and cs.source_id = fact.source_id))
      )
    union
    select p.id, p.campaign_id from public.post_variants p
    where p.workspace_id = fact.workspace_id and p.status in ('draft', 'in_review', 'changes_requested')
      and p.claims @> jsonb_build_array(jsonb_build_object('factId', fact.id::text))
    union
    select p.id, p.campaign_id from public.flags f join public.post_variants p on p.id = f.post_variant_id
    where f.workspace_id = fact.workspace_id and f.kind = 'missing_fact' and f.status = 'resolved'
      and f.detail ->> 'filled_from' = fact.id::text
      and p.status in ('draft', 'in_review', 'changes_requested')
  loop
    perform private.enqueue_job(fact.workspace_id, 'check_post',
      jsonb_build_object('post_id', post.id, 'campaign_id', post.campaign_id), 'check_post:' || post.id::text);
  end loop;
  return null;
end;
$$;

revoke execute on function private.fact_changed() from public;

-------------------------------------------------------------------------------
-- Creating a campaign: old offers are left out of the default
-------------------------------------------------------------------------------

-- As in 20261231250000, with one change: the business files a campaign uses
-- when none are named leave out those that look like a one-time offer.
-- Files named in source_ids are used as before. Same signature and grants.
create or replace function public.create_campaign(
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
          -- An old offer (a flyer with a discount or promotion dates that
          -- nobody said is a business file) is used only when chosen.
          and not private.looks_like_offer(s.id)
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

-------------------------------------------------------------------------------
-- Moving an offer file from the Library to a campaign
-------------------------------------------------------------------------------

-- The file becomes that campaign's own: it leaves the Library and the Facts
-- page, the campaign uses it, and conflicts are worked out again (it is now
-- compared with that campaign's files, not the business files). Only a
-- business file, never the brand logo, and only to a campaign of the same
-- workspace. Campaigns that already used it keep it, as they keep the rest
-- of what they were written from.
create function public.move_source_to_campaign(source uuid, campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  file public.sources;
  target public.campaigns;
  post record;
begin
  perform private.current_user_id();
  select * into file from public.sources s where s.id = source;
  if file.id is null or not private.has_role(file.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into target from public.campaigns c where c.id = campaign and c.workspace_id = file.workspace_id;
  if target.id is null then
    raise exception 'invalid_campaign' using errcode = '22023';
  end if;
  if not file.business then
    raise exception 'not_business' using errcode = '22023';
  end if;
  if exists (select 1 from public.brand_kits b where b.workspace_id = file.workspace_id and b.logo_source_id = file.id) then
    raise exception 'brand_logo' using errcode = '22023';
  end if;
  -- The campaign already has this very file as its own.
  if file.sha256 is not null and exists (
    select 1 from public.sources s
    where s.workspace_id = file.workspace_id and s.sha256 = file.sha256 and s.campaign_id = target.id and s.status <> 'failed'
  ) then
    raise exception 'already_there' using errcode = '22023';
  end if;

  update public.sources s set campaign_id = target.id where s.id = file.id;
  if file.role = 'fact_source' and file.status <> 'failed' then
    insert into public.campaign_sources (campaign_id, source_id, workspace_id)
    values (target.id, file.id, file.workspace_id)
    on conflict do nothing;
  end if;
  perform private.enqueue_job(file.workspace_id, 'crosscheck_facts', jsonb_build_object('scope', 'conflicts'),
    'crosscheck_facts:conflicts:' || file.workspace_id::text);
  -- Its posts are checked again, so a missing detail the moved file gives is asked for (and filled once confirmed).
  for post in
    select p.id from public.post_variants p
    where p.campaign_id = target.id and p.status in ('draft', 'in_review', 'changes_requested')
  loop
    perform private.enqueue_job(file.workspace_id, 'check_post',
      jsonb_build_object('post_id', post.id, 'campaign_id', target.id), 'check_post:' || post.id::text);
  end loop;
end;
$$;

revoke execute on function public.move_source_to_campaign(uuid, uuid) from public, anon;
grant execute on function public.move_source_to_campaign(uuid, uuid) to authenticated;

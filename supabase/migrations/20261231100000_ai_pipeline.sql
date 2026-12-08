-- The AI pipeline. A campaign's posts are written, designed, drawn, reviewed
-- and polished by AI before anyone sees them:
--
--   writing → designing → reviewing → polishing → ready
--
-- Each post moves through its own review states (designing, awaiting_preview,
-- reviewing, fixing) and is shown once it has passed, or once the AI could not
-- fix it in two rounds (attention). The open campaign page draws each post at
-- review size into the private previews bucket; the job runner shows those
-- images to a vision model.
--
-- The owner also chooses which details posts may mention: a fact or a kind of
-- fact (a price, say) left out is never written, and a post that mentions one
-- is flagged.

-------------------------------------------------------------------------------
-- Campaigns
-------------------------------------------------------------------------------

alter table public.campaigns
  add column stage text check (stage in ('writing', 'designing', 'reviewing', 'polishing', 'ready')),
  add column excluded_fact_ids uuid[] not null default '{}' check (cardinality(excluded_fact_ids) <= 500),
  add column excluded_attributes text[] not null default '{}' check (
    excluded_attributes <@ array[
      'price', 'discount', 'promo_start_date', 'promo_end_date', 'feature', 'terms', 'contact', 'location', 'hours', 'other'
    ]::text[]
  );

-------------------------------------------------------------------------------
-- Posts
-------------------------------------------------------------------------------

alter table public.post_variants
  -- The post's creative idea: its angle, hook and visual idea.
  add column concept jsonb not null default '{}'::jsonb
    check (jsonb_typeof(concept) = 'object' and octet_length(concept::text) <= 4000),
  -- The words written for the graphic: headline, subline, button and badge.
  add column image_text jsonb not null default '{}'::jsonb
    check (jsonb_typeof(image_text) = 'object' and octet_length(image_text::text) <= 4000),
  -- Posts written before the pipeline count as reviewed.
  add column review_state text not null default 'passed'
    check (review_state in ('designing', 'awaiting_preview', 'reviewing', 'fixing', 'passed', 'attention')),
  add column review_round int not null default 0 check (review_round between 0 and 10),
  -- The latest review: score, issues, and a note for the human reviewer.
  add column review jsonb not null default '{}'::jsonb
    check (jsonb_typeof(review) = 'object' and octet_length(review::text) <= 32000),
  add column alt_text text check (char_length(alt_text) <= 1000),
  -- Which open page is drawing the post's previews, and where they go.
  add column preview_token uuid,
  add column preview_claimed_until timestamptz,
  add column revealed_at timestamptz;

create index post_variants_review_state_idx on public.post_variants (campaign_id, review_state);

-------------------------------------------------------------------------------
-- Designs: a fingerprint of the AI's choices, so no two designs repeat
-------------------------------------------------------------------------------

alter table public.designs
  add column fingerprint text check (fingerprint ~ '^[0-9a-f]{16,64}$');

create index designs_fingerprint_idx on public.designs (workspace_id, fingerprint) where fingerprint is not null;

-------------------------------------------------------------------------------
-- Images and sources: what the AI read off them
-------------------------------------------------------------------------------

-- Role (logo, product, people, scene...), focal point, main colours and quality.
alter table public.assets
  add column tags jsonb not null default '{}'::jsonb
    check (jsonb_typeof(tags) = 'object' and octet_length(tags::text) <= 4000);

-- The label the AI suggests for an upload, for a person to apply.
alter table public.sources
  add column suggested_role public.source_role;

-------------------------------------------------------------------------------
-- Brand kit: a logo alone no longer fixes the colours
-------------------------------------------------------------------------------

alter table public.brand_kits
  add column colors_saved boolean not null default true;

grant insert (colors_saved) on public.brand_kits to authenticated;
grant update (colors_saved) on public.brand_kits to authenticated;

create or replace function public.save_brand_kit(ws uuid, kit_colors jsonb, kit_fonts jsonb, kit_voice_notes text)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.brand_kits (workspace_id, colors, fonts, voice_notes, colors_saved)
  values (ws, kit_colors, kit_fonts, coalesce(kit_voice_notes, ''), true)
  on conflict (workspace_id) do update
    set colors = excluded.colors, fonts = excluded.fonts, voice_notes = excluded.voice_notes, colors_saved = true;
$$;

-- Setting a logo on a kit nobody has saved keeps the colours open: they come
-- from the AI's reading of the brand until an owner saves them.
create or replace function public.set_brand_logo(ws uuid, logo uuid, default_colors jsonb, default_fonts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.brand_kits (workspace_id, logo_source_id, colors, fonts, colors_saved)
  values (ws, logo, default_colors, default_fonts, false)
  on conflict (workspace_id) do update set logo_source_id = excluded.logo_source_id;
$$;

-- What the AI read off the brand's logo, style references and website: a
-- palette by role, fonts, mood and image style. An owner accepts or edits it.
create table public.brand_suggestions (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  suggestion jsonb not null check (jsonb_typeof(suggestion) = 'object' and octet_length(suggestion::text) <= 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.brand_suggestions enable row level security;

create policy brand_suggestions_select on public.brand_suggestions for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.brand_suggestions to authenticated;
grant select, insert, update, delete on public.brand_suggestions to service_role;

-------------------------------------------------------------------------------
-- Campaign form suggestions
-------------------------------------------------------------------------------

-- What the AI suggests for a new campaign from the chosen sources: audience,
-- key message, desired action, and the key details to mention.
create table public.campaign_suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  source_ids uuid[] not null check (cardinality(source_ids) between 1 and 50),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  result jsonb not null default '{}'::jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16000),
  created_at timestamptz not null default now()
);

create index campaign_suggestions_workspace_idx on public.campaign_suggestions (workspace_id, created_at desc);

alter table public.campaign_suggestions enable row level security;

create policy campaign_suggestions_select on public.campaign_suggestions for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

grant select on public.campaign_suggestions to authenticated;
grant select, insert, update, delete on public.campaign_suggestions to service_role;

create function public.request_campaign_suggestion(ws uuid, source_ids uuid[])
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

revoke execute on function public.request_campaign_suggestion(uuid, uuid[]) from public, anon;
grant execute on function public.request_campaign_suggestion(uuid, uuid[]) to authenticated;

-------------------------------------------------------------------------------
-- What each AI call cost, for the daily budget
-------------------------------------------------------------------------------

alter table public.ai_calls
  add column cost_usd numeric(12, 6) check (cost_usd >= 0);

create index ai_calls_cost_idx on public.ai_calls (workspace_id, created_at) where cost_usd is not null;

-------------------------------------------------------------------------------
-- Previews for the AI review
-------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('previews', 'previews', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- Who may put a post's preview images in the previews bucket: any member, at
-- <workspace>/<post>/<token>/<slide>-<ratio>.jpg, while the post waits for
-- its previews and the token is the one its claim handed out.
create function private.may_upload_preview(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.post_variants p
    where p.review_state = 'awaiting_preview'
      and p.preview_token is not null
      and p.workspace_id in (select private.my_workspace_ids())
      and object_name ~ (
        '^' || p.workspace_id::text || '/' || p.id::text || '/' || p.preview_token::text || '/[0-9]{1,2}-(1x1|4x5|1\.91x1|9x16)\.jpg$'
      )
  );
$$;

revoke execute on function private.may_upload_preview(text) from public;
grant execute on function private.may_upload_preview(text) to authenticated;

create policy "members add preview images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'previews' and private.may_upload_preview(name));

-- One open page draws a post's previews at a time. Returns where to put them
-- (the claim's token) and which design revision to draw, or nothing when the
-- post does not need drawing or another page is on it.
create function public.claim_preview(post uuid)
returns table (token uuid, revision int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  fresh uuid := gen_random_uuid();
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.post_variants p
  set preview_token = fresh, preview_claimed_until = now() + interval '45 seconds'
  where p.id = post
    and p.review_state = 'awaiting_preview'
    and (p.preview_claimed_until is null or p.preview_claimed_until < now());
  if not found then
    return;
  end if;
  return query select fresh, coalesce((select d.revision from public.designs d where d.post_variant_id = post), 0);
end;
$$;

-- The previews are in: the post goes to the reviewer.
create function public.submit_previews(post uuid, preview uuid, image_ratios text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  wanted int := cardinality(coalesce(image_ratios, '{}'));
  found_count int;
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.is_member(row.workspace_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.review_state <> 'awaiting_preview' or row.preview_token is distinct from preview then
    raise exception 'preview_stale' using errcode = '22023';
  end if;
  if wanted not between 1 and 40
    or exists (select 1 from unnest(image_ratios) r where r not in ('1:1', '4:5', '1.91:1', '9:16')) then
    raise exception 'invalid_preview' using errcode = '22023';
  end if;
  select count(*) into found_count
  from storage.objects o
  where o.bucket_id = 'previews'
    and o.name like row.workspace_id::text || '/' || row.id::text || '/' || preview::text || '/%';
  if found_count = 0 then
    raise exception 'preview_missing' using errcode = '22023';
  end if;
  update public.post_variants p
  set review_state = 'reviewing', preview_claimed_until = null
  where p.id = post;
  perform private.enqueue_job(
    row.workspace_id,
    'review_post',
    jsonb_build_object('post_id', row.id, 'campaign_id', row.campaign_id, 'preview', preview, 'ratios', to_jsonb(image_ratios)),
    'review_post:' || row.id::text
  );
end;
$$;

revoke execute on function public.claim_preview(uuid) from public, anon;
revoke execute on function public.submit_previews(uuid, uuid, text[]) from public, anon;
grant execute on function public.claim_preview(uuid) to authenticated;
grant execute on function public.submit_previews(uuid, uuid, text[]) to authenticated;

-------------------------------------------------------------------------------
-- Creating a campaign, now with the details to leave out
-------------------------------------------------------------------------------

drop function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid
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
  source_ids uuid[],
  campaign_content_type public.content_type default null,
  campaign_tone public.content_tone default null,
  recommendation uuid default null,
  excluded_facts uuid[] default '{}',
  excluded_attrs text[] default '{}'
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

  insert into public.campaign_sources (campaign_id, source_id, workspace_id)
  select new_id, chosen.id, ws from (select distinct unnest(coalesce(source_ids, '{}')) as id) chosen;

  perform private.enqueue_job(ws, 'generate_campaign', jsonb_build_object('campaign_id', new_id),
    'generate_campaign:' || new_id::text);
  return new_id;
end;
$$;

revoke execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid, uuid[], text[]
) from public, anon;
grant execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone, uuid, uuid[], text[]
) to authenticated;

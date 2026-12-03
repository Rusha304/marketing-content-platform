-- M15: content types. A campaign can ask for one kind of content (and a
-- tone); its posts carry a type with where it came from: the campaign, the
-- classifier, or a person. A person's choice is never replaced by the
-- classifier. Analytics (M16) and recommendations (M17) group results by it.

create type public.content_type as enum (
  'informative', 'entertaining', 'inspirational', 'promotional',
  'announcement', 'behind_the_scenes', 'social_proof', 'interactive'
);
create type public.content_tone as enum ('playful', 'warm', 'professional', 'bold');
-- Where a label came from. The classifier never overwrites 'person'.
create type public.label_source as enum ('campaign', 'classifier', 'person');

-- The recommendation and experiment arm a campaign was started from get their
-- foreign keys with their tables in M17.
alter table public.campaigns
  add column content_type public.content_type,
  add column tone public.content_tone,
  add column recommendation_id uuid,
  add column experiment_arm_id uuid;

alter table public.post_variants
  add column content_type public.content_type,
  add column content_type_source public.label_source,
  add column content_type_confidence real,
  add constraint post_variants_content_type_labelled
    check ((content_type is null) = (content_type_source is null)),
  add constraint post_variants_content_type_confidence
    check (content_type_confidence is null or (content_type_confidence >= 0 and content_type_confidence <= 1));

create index post_variants_content_type_idx on public.post_variants (workspace_id, content_type);

-------------------------------------------------------------------------------
-- New posts take their campaign's type
-------------------------------------------------------------------------------

create function private.post_type_from_campaign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted public.content_type;
begin
  if new.content_type is null then
    select c.content_type into wanted from public.campaigns c
    where c.id = new.campaign_id and c.workspace_id = new.workspace_id;
    if wanted is not null then
      new.content_type := wanted;
      new.content_type_source := 'campaign';
      new.content_type_confidence := null;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.post_type_from_campaign() from public;

create trigger post_variants_type_from_campaign before insert on public.post_variants
  for each row execute function private.post_type_from_campaign();

-------------------------------------------------------------------------------
-- A person chooses a post's type
-------------------------------------------------------------------------------

-- Owners and editors. Once set, the classifier leaves it alone.
create function public.set_post_content_type(post uuid, new_type public.content_type)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
begin
  if new_type is null then
    raise exception 'invalid_type' using errcode = '22023';
  end if;
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.content_type is not distinct from new_type and row.content_type_source = 'person' then
    return;
  end if;
  update public.post_variants p
  set content_type = new_type, content_type_source = 'person', content_type_confidence = null
  where p.id = post;
  perform private.audit(row.workspace_id, uid, 'post.content_type_set', 'post_variant', post,
    jsonb_build_object('from', row.content_type, 'to', new_type, 'campaign_id', row.campaign_id));
end;
$$;

revoke execute on function public.set_post_content_type(uuid, public.content_type) from public, anon;
grant execute on function public.set_post_content_type(uuid, public.content_type) to authenticated;

-------------------------------------------------------------------------------
-- Creating a campaign, now with an optional type and tone
-------------------------------------------------------------------------------

-- A new signature: the old one is dropped so the Data API never has two to
-- choose between.
drop function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[]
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
  campaign_tone public.content_tone default null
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
    desired_action, target_url, key_message, content_type, tone, status, created_by
  ) values (
    ws, btrim(campaign_name), btrim(campaign_audience), campaign_objective, nullif(btrim(campaign_objective_details), ''),
    campaign_languages, campaign_channels, campaign_action, nullif(btrim(campaign_link), ''),
    nullif(btrim(campaign_message), ''), campaign_content_type, campaign_tone, 'generating', uid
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
  public.content_type, public.content_tone
) from public, anon;
grant execute on function public.create_campaign(
  uuid, text, text, public.campaign_objective, text, text[], public.channel[], public.desired_action, text, text, uuid[],
  public.content_type, public.content_tone
) to authenticated;

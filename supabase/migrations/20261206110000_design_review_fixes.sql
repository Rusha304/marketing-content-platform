-- Fixes from the M5 review: details supplied later reach text typed into a
-- graphic, a deleted photo no longer blocks saving a design, and claims made
-- only by text since removed from a graphic stop being flagged.

-------------------------------------------------------------------------------
-- Supplying a detail fills its placeholder in graphics too
-------------------------------------------------------------------------------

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

-------------------------------------------------------------------------------
-- Saving a design
-------------------------------------------------------------------------------

create or replace function public.save_design(post uuid, design jsonb, base_revision int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.post_variants;
  current public.designs;
  photo text;
  next_revision int;
begin
  select * into target from public.post_variants p where p.id = post;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  if target.busy then
    raise exception 'post_busy' using errcode = '22023';
  end if;

  if design is null or jsonb_typeof(design) <> 'object' or octet_length(design::text) > 64000
    or design ->> 'version' is distinct from '1'
    or not (design ->> 'template' = any (private.template_keys()))
    or jsonb_typeof(coalesce(design -> 'text', '{}'::jsonb)) <> 'object'
    or jsonb_typeof(coalesce(design -> 'frames', '{}'::jsonb)) <> 'object'
    or exists (
      select 1 from jsonb_each(coalesce(design -> 'text', '{}'::jsonb)) t
      where jsonb_typeof(t.value) <> 'string' or char_length(t.value #>> '{}') > 500
    ) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;

  select * into current from public.designs d where d.post_variant_id = post for update;

  -- A new photo must be one of this workspace's assets. The photo already
  -- stored may have been deleted since; keeping it must not block every save.
  photo := design ->> 'photo';
  if photo is not null and photo is distinct from current.scene ->> 'photo' and not exists (
    select 1 from public.assets a where a.id::text = photo and a.workspace_id = target.workspace_id
  ) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;
  if current.id is null then
    insert into public.designs (workspace_id, post_variant_id, template_key, scene, updated_by)
    values (target.workspace_id, post, design ->> 'template', design, uid)
    returning revision into next_revision;
  else
    if current.revision <> base_revision then
      raise exception 'stale_design' using errcode = '40001';
    end if;
    update public.designs d
    set scene = design, template_key = design ->> 'template', revision = d.revision + 1,
        updated_by = uid, updated_at = now()
    where d.id = current.id
    returning revision into next_revision;
  end if;

  -- Typed text is copy too: check the post again when it changed.
  if current.id is null or coalesce(current.scene -> 'text', '{}'::jsonb) <> coalesce(design -> 'text', '{}'::jsonb) then
    -- Claims the deterministic check found are found again from the new text;
    -- ones only the old text made go. Statements a model flagged, and claims a
    -- person marked checked, stay.
    delete from public.flags f
    where f.post_variant_id = post and f.kind = 'unverified_claim' and f.status = 'open'
      and coalesce(f.detail ->> 'kind', '') <> 'statement';
    update public.post_variants p set checked_at = null where p.id = post;
    perform private.enqueue_job(target.workspace_id, 'check_post',
      jsonb_build_object('post_id', post, 'campaign_id', target.campaign_id), 'check_post:' || post::text);
  end if;
  return next_revision;
end;
$$;

revoke execute on function public.save_design(uuid, jsonb, int) from public, anon;
grant execute on function public.save_design(uuid, jsonb, int) to authenticated;

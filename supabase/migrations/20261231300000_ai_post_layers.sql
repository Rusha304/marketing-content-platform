-- A campaign's lead post can now be made whole by the image model and kept
-- editable (lib/jobs/handlers/ai-post.ts): its design (designs.scene) holds
-- `aiPost.frames.<ratio>.plate`, the asset id of the picture without its
-- words, one per size, and the places where the app draws the words, logo,
-- button and badge. A plate is drawn like a photo, so:
--
-- 1. a design saved by a person may only name plates of its own workspace
--    (ones it already has may since have been deleted: keeping them must not
--    block every save), as with a chosen photo or a generated background;
-- 2. an approved version freezes the plates with its photos, so its export
--    draws them (post_snapshot as in 20261231281000_product_cutouts.sql, with
--    each photo's cutout and backdrop colour, plus the plates);
-- 3. the sweep of generated images keeps a plate any design or approved
--    version still draws, and removes one nothing draws any more (the post
--    was designed again), whether or not its post and campaign remain.
--
-- Plates are stored like illustrations: bucket 'assets', no source, tags
-- {generated: true, role: "plate", campaign, post, ratio}; generated images
-- are never offered as photos (lib/campaigns/context.ts).

-- The plate ids a design names, as text; none for a design without them.
create or replace function private.design_plates(scene jsonb)
returns setof text
language sql
immutable
set search_path = ''
as $$
  select f.value ->> 'plate'
  from jsonb_each(
    case when jsonb_typeof(scene -> 'aiPost' -> 'frames') = 'object' then scene -> 'aiPost' -> 'frames' else '{}'::jsonb end
  ) f
  where jsonb_typeof(f.value) = 'object' and jsonb_typeof(f.value -> 'plate') = 'string';
$$;

revoke execute on function private.design_plates(jsonb) from public, anon, authenticated;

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
  background text;
  next_revision int;
begin
  select * into target from public.post_variants p where p.id = post;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
  if target.busy or target.review_state not in ('passed', 'attention') then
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
  -- So must a generated background the art director chose, kept or new on the same terms.
  background := design -> 'art' ->> 'background';
  if (design ? 'art' and jsonb_typeof(design -> 'art') <> 'object')
    or (background is not null and background is distinct from current.scene -> 'art' ->> 'background' and not exists (
      select 1 from public.assets a where a.id::text = background and a.workspace_id = target.workspace_id
    )) then
    raise exception 'invalid_design' using errcode = '22023';
  end if;
  -- And so must the plates of a post the image model made: new ones are this workspace's assets.
  if (design ? 'aiPost' and jsonb_typeof(design -> 'aiPost') <> 'object')
    or exists (
      select 1 from private.design_plates(design) as plate(id)
      where not exists (select 1 from private.design_plates(current.scene) as kept(id) where kept.id = plate.id)
        and not exists (select 1 from public.assets a where a.id::text = plate.id and a.workspace_id = target.workspace_id)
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

  -- The description of the graphic was written for the old one.
  if current.id is null or current.scene is distinct from design then
    update public.post_variants p set alt_text = null where p.id = post and p.alt_text is not null;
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
    -- And, as after a rewrite, the model looks for unsupported statements in
    -- that language's posts; while the campaign is still being written, that
    -- check runs when it becomes ready anyway.
    if exists (select 1 from public.campaigns c where c.id = target.campaign_id and c.status = 'ready') then
      perform private.enqueue_job(target.workspace_id, 'verify_claims',
        jsonb_build_object('campaign_id', target.campaign_id, 'language', target.language),
        'verify_claims:' || target.campaign_id::text || ':' || target.language);
    end if;
  end if;
  return next_revision;
end;
$$;

create or replace function private.post_snapshot(post public.post_variants)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with design as (
    select d.scene from public.designs d where d.post_variant_id = post.id
  ),
  kit as (
    select k.colors, k.fonts, k.logo_source_id, k.colors_saved from public.brand_kits k where k.workspace_id = post.workspace_id
  ),
  logo as (
    select a.bucket, a.storage_path from public.assets a, kit
    where a.source_id = kit.logo_source_id and a.kind = 'image' and a.bucket = 'sources'
    limit 1
  ),
  photo_ids as (
    select post.asset_id as id
    union
    select (d.scene ->> 'photo')::uuid from design d where d.scene ->> 'photo' ~ '^[0-9a-f-]{36}$'
    union
    -- A generated background is drawn like a photo.
    select (d.scene -> 'art' ->> 'background')::uuid from design d where d.scene -> 'art' ->> 'background' ~ '^[0-9a-f-]{36}$'
    union
    -- So are the plates of a post the image model made.
    select plate.id::uuid from design d cross join lateral private.design_plates(d.scene) as plate(id) where plate.id ~ '^[0-9a-f-]{36}$'
  ),
  photos as (
    -- 'cutout': the photo with its plain background removed (assets bucket),
    -- frozen too, so an export draws what the reviewer saw; 'backdrop': the
    -- colour of the plain background it was cut from (product cutouts).
    select coalesce(jsonb_object_agg(a.id::text, jsonb_build_object('bucket', a.bucket, 'path', a.storage_path, 'focus', a.tags -> 'focus', 'cutout', a.cutout_path, 'backdrop', a.tags ->> 'backdrop')), '{}'::jsonb) as value
    from public.assets a join photo_ids p on p.id = a.id
    where a.workspace_id = post.workspace_id
  ),
  fact_ids as (
    select distinct (c ->> 'factId') as id
    from jsonb_array_elements(post.claims) c
    where c ->> 'factId' ~ '^[0-9a-f-]{36}$'
  ),
  facts as (
    select coalesce(jsonb_object_agg(f.id::text, jsonb_build_object('attribute', f.attribute, 'status', f.status)), '{}'::jsonb) as value
    from public.facts f join fact_ids i on i.id::uuid = f.id
    where f.workspace_id = post.workspace_id
  )
  select jsonb_build_object(
    'post', jsonb_build_object(
      'id', post.id, 'campaign_id', post.campaign_id, 'channel', post.channel, 'language', post.language,
      'format', post.format, 'headline', post.headline, 'caption', post.caption, 'cta', post.cta,
      'link', post.link, 'hashtags', to_jsonb(post.hashtags), 'slides', post.slides, 'claims', post.claims,
      'asset_id', post.asset_id, 'template_key', post.template_key,
      'image_text', post.image_text,
      -- The review's description of the graphic: published with the first image.
      'alt_text', post.alt_text
    ),
    'design', coalesce((select scene from design), 'null'::jsonb),
    'brand', jsonb_build_object(
      'colors', (select colors from kit),
      'fonts', (select fonts from kit),
      -- Without a saved kit, graphics take their colours from the palette
      -- read off the business's style references; freezing it here keeps
      -- the approved images in the colours the reviewer saw.
      'palette', (select s.visual from public.style_profiles s where s.workspace_id = post.workspace_id),
      -- Until an owner saves the colours, graphics use the AI's reading of
      -- the brand; freezing both keeps exports in the look the reviewer saw.
      'colors_saved', coalesce((select colors_saved from kit), false),
      'suggestion', (select b.suggestion from public.brand_suggestions b where b.workspace_id = post.workspace_id),
      'logo', (select jsonb_build_object('bucket', bucket, 'path', storage_path) from logo)
    ),
    'photos', (select value from photos),
    'facts', (select value from facts)
  );
$$;

-- Generated images older than `older_than` that nothing draws any more: their
-- campaign is gone; or (for an illustration) the post it was made for is gone;
-- or it is a plate (no longer drawn once its post is designed again); and no
-- post shows it as its photo, no design draws it (as a background, a chosen
-- photo or a plate) and no approved version froze it.
create or replace function public.unused_backgrounds(older_than interval, max_rows int)
returns table (id uuid, storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.storage_path
  from public.assets a
  where a.bucket = 'assets'
    and a.source_id is null
    and a.tags @> '{"generated": true}'::jsonb
    and a.created_at < now() - older_than
    and (
      not exists (select 1 from public.campaigns c where c.id::text = a.tags ->> 'campaign')
      or (
        a.tags ->> 'role' = 'illustration'
        and not exists (select 1 from public.post_variants p where p.id::text = a.tags ->> 'post')
      )
      or a.tags ->> 'role' = 'plate'
    )
    and not exists (select 1 from public.post_variants p where p.asset_id = a.id)
    and not exists (
      select 1 from public.designs d
      where d.workspace_id = a.workspace_id
        and (
          d.scene -> 'art' ->> 'background' = a.id::text
          or d.scene ->> 'photo' = a.id::text
          or exists (select 1 from private.design_plates(d.scene) as plate(id) where plate.id = a.id::text)
        )
    )
    and not exists (
      select 1 from public.post_versions v
      where v.workspace_id = a.workspace_id and v.snapshot -> 'photos' ? a.id::text
    )
  order by a.created_at
  limit greatest(1, least(max_rows, 500));
$$;

revoke execute on function public.unused_backgrounds(interval, int) from public, anon, authenticated;
grant execute on function public.unused_backgrounds(interval, int) to service_role;

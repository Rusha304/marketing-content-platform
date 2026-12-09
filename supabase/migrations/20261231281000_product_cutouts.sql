-- Product cutouts. A photo of a product on a plain background (a studio or
-- catalogue shot) also gets a copy with that background removed: a
-- transparent PNG trimmed to the product, which a design can stand on the
-- brand's own colours instead of a white box. The job runner makes it when
-- the image is read, or the first time a design picks the photo
-- (lib/ingest/cutout.ts). It lives in the assets bucket under the image's
-- workspace and source, so the existing read policy covers it and deleting
-- the source removes it; rows stay readable and writable exactly as before
-- (members read, only the runner writes). Like generated backgrounds it is
-- the app's own work and does not count against the workspace's storage.

alter table public.assets
  add column cutout_path text
    check (cutout_path is null or (length(cutout_path) <= 500 and split_part(cutout_path, '/', 1) = workspace_id::text));

comment on column public.assets.cutout_path is
  'Path in the assets bucket of a transparent PNG of the image with its plain background removed, or null.';

-------------------------------------------------------------------------------
-- The orphan sweep keeps cutouts
-------------------------------------------------------------------------------

create or replace function public.orphaned_files(older_than interval, max_rows int)
returns table (bucket text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id in ('sources', 'assets')
    and o.created_at < now() - older_than
    and not exists (
      select 1 from public.sources s
      where o.bucket_id = 'sources'
        and s.storage_path = o.name
        -- A rejected upload's file is removed and its size zeroed; a file
        -- that reappears there was written by a stale token.
        and not (s.status = 'failed' and s.size_bytes = 0)
    )
    and not exists (
      select 1 from public.assets a
      where a.bucket = o.bucket_id and a.storage_path = o.name
    )
    -- A photo's cutout belongs to its asset as much as the photo does.
    and not exists (
      select 1 from public.assets a
      where o.bucket_id = 'assets' and a.cutout_path = o.name
    )
    -- Keyframes of a video still being processed are not assets yet.
    and not exists (
      select 1 from public.sources s
      where o.bucket_id = 'assets'
        and s.status in ('uploading', 'pending', 'processing', 'needs_model')
        and o.name like s.workspace_id::text || '/' || s.id::text || '/%'
    )
  order by o.created_at
  limit greatest(1, least(max_rows, 200));
$$;


-------------------------------------------------------------------------------
-- The approved version keeps its photos' cutouts
-------------------------------------------------------------------------------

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
  ),
  photos as (
    -- 'cutout': the photo with its plain background removed (assets bucket),
    -- frozen too, so an export draws what the reviewer saw.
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

-------------------------------------------------------------------------------
-- Photos a campaign may use, with their cutouts
-------------------------------------------------------------------------------

-- campaign_assets (20261231250000_campaign_material.sql) as it was, plus
-- cutout_path, so the art director knows which photos can stand free on the
-- page. A function's returned columns cannot be changed in place, so it is
-- dropped and made again; everything else (the filter, stable, the empty
-- search_path, service_role only) is unchanged.
drop function if exists public.campaign_assets(uuid);
create function public.campaign_assets(campaign uuid)
returns table (
  id uuid, workspace_id uuid, source_id uuid, kind public.asset_kind, description text, tags jsonb, created_at timestamptz,
  cutout_path text
)
language sql
stable
set search_path = ''
as $$
  select a.id, a.workspace_id, a.source_id, a.kind, a.description, a.tags, a.created_at, a.cutout_path
  from public.assets a
  join public.campaigns c on c.id = campaign and c.workspace_id = a.workspace_id
  left join public.sources s on s.id = a.source_id
  where a.source_id is null or s.business or s.campaign_id = campaign;
$$;
revoke execute on function public.campaign_assets(uuid) from public, anon, authenticated;
grant execute on function public.campaign_assets(uuid) to service_role;

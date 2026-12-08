-- The AI art director now composes each post's layout itself (M19,
-- lib/design/layout). Two things follow for the database:
--
-- 1. No two posts of a campaign may share a layout. Sibling posts are
--    designed side by side, so a check in the job alone can race: each post
--    claims its layout's key here, and the unique index refuses a key another
--    post of the campaign already holds (lib/jobs/handlers/pipeline.ts).
--
-- 2. A post with no fitting photo gets an illustration made by an image model,
--    stored like a generated background (tags {role: "illustration",
--    generated: true, campaign, post}) and drawn as the post's photo. The
--    sweep of generated images must never remove one a post, a design or an
--    approved version still draws, and removes one whose post is gone (the
--    campaign was written again) even while its campaign stays.

alter table public.post_variants add column layout_key text check (layout_key is null or length(layout_key) <= 200);

comment on column public.post_variants.layout_key is
  'The key of the layout the AI composed for this post (lib/jobs/handlers/pipeline.ts layoutKey); unique within the campaign.';

create unique index post_variants_layout_key_idx on public.post_variants (campaign_id, layout_key) where layout_key is not null;

-- The sweep asks whether any post draws an image; deleting an asset also sets
-- its posts' asset_id to null. Both look posts up by asset.
create index if not exists post_variants_asset_idx on public.post_variants (asset_id) where asset_id is not null;

-- Generated images older than `older_than` that nothing draws any more: their
-- campaign is gone, or (for an illustration) the post it was made for is gone;
-- and no post shows it as its photo, no design draws it (as a background or a
-- chosen photo) and no approved version froze it.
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
    )
    and not exists (select 1 from public.post_variants p where p.asset_id = a.id)
    and not exists (
      select 1 from public.designs d
      where d.workspace_id = a.workspace_id
        and (d.scene -> 'art' ->> 'background' = a.id::text or d.scene ->> 'photo' = a.id::text)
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

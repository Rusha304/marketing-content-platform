-- Backgrounds the AI makes for a campaign (two images per campaign) are the
-- app's own work, not the workspace's uploads: they no longer count against
-- its storage, so making campaigns can never block uploads. They are removed
-- once their campaign is deleted and nothing draws them any more
-- (lib/jobs/sweep.ts sweepUnusedBackgrounds).

-- Everything a workspace stores: every uploaded file, whatever its status,
-- plus keyframes and page preview images, but not generated backgrounds.
create or replace function private.storage_used(ws uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select sum(s.size_bytes) from public.sources s
    where s.workspace_id = ws and s.kind = 'file'
  ), 0) + coalesce((
    select sum(a.size_bytes) from public.assets a
    where a.workspace_id = ws and a.bucket = 'assets'
      and not (a.source_id is null and a.tags @> '{"generated": true}'::jsonb)
  ), 0);
$$;

-- Generated backgrounds older than `older_than` whose campaign is gone and
-- that no design or approved version draws.
create function public.unused_backgrounds(older_than interval, max_rows int)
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
    and not exists (select 1 from public.campaigns c where c.id::text = a.tags ->> 'campaign')
    and not exists (
      select 1 from public.designs d
      where d.workspace_id = a.workspace_id and d.scene -> 'art' ->> 'background' = a.id::text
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

-- Whether the AI is reading the brand's look right now (a new logo, a new
-- style reference, or "Read my brand again"), so the Brand page can wait for
-- the reading instead of asking the person to reload. Members only; jobs stay
-- hidden otherwise.
create function public.brand_reading_pending(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_member(ws) and exists (
    select 1 from public.jobs j
    where j.workspace_id = ws
      and j.type = 'analyze_brand'
      and j.status in ('queued', 'running')
  );
$$;

revoke execute on function public.brand_reading_pending(uuid) from public, anon;
grant execute on function public.brand_reading_pending(uuid) to authenticated;

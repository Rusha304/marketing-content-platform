-- More for the AI pipeline: asking for the brand to be read again, and
-- clearing preview images a closed page left behind.

-- An owner or editor asks the AI to read the brand's look again (after
-- changing the logo, say). The reading arrives as a suggestion.
create function public.request_brand_reading(ws uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.current_user_id();
  if not private.has_role(ws, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.take_rate_limit('brand_reading', 20, interval '1 hour');
  perform private.enqueue_job(ws, 'analyze_brand', '{}'::jsonb, 'analyze_brand:' || ws::text);
end;
$$;

revoke execute on function public.request_brand_reading(uuid) from public, anon;
grant execute on function public.request_brand_reading(uuid) to authenticated;

-- Preview images older than `older_than`: the review deletes its own, so
-- these were drawn for a review that never ran (the page was closed, a
-- newer claim replaced them).
create function public.stale_previews(older_than interval, max_rows int)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'previews'
    and o.created_at < now() - older_than
  order by o.created_at
  limit greatest(1, least(max_rows, 1000));
$$;

revoke execute on function public.stale_previews(interval, int) from public, anon, authenticated;
grant execute on function public.stale_previews(interval, int) to service_role;

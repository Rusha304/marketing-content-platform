-- "Write the posts again" (M13) replaces a campaign's draft posts. A post
-- that went out once is a draft again after Reopen (M7), but its published
-- record, and the analytics that follow it (M16), must not go with it. Such a
-- campaign is not rewritten; its posts are edited instead.

create or replace function public.write_campaign_again(campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.campaigns;
begin
  perform private.current_user_id();
  select * into row from public.campaigns c where c.id = campaign for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status <> 'ready' then
    raise exception 'campaign_busy' using errcode = '22023';
  end if;
  perform 1 from public.post_variants p where p.campaign_id = campaign for update;
  if exists (
    select 1 from public.post_variants p
    where p.campaign_id = campaign and (p.busy or p.status <> 'draft')
  ) then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- Published once: its record stays.
  if exists (
    select 1 from public.scheduled_posts s
    join public.post_variants p on p.id = s.post_variant_id
    where p.campaign_id = campaign and (s.status = 'published' or s.external_post_id is not null)
  ) then
    raise exception 'post_published' using errcode = '22023';
  end if;
  perform private.take_rate_limit('generate', 30, interval '1 hour');
  update public.post_variants p set busy = true where p.campaign_id = campaign;
  update public.campaigns c set status = 'generating', error_code = null, error_params = '{}' where c.id = campaign;
  perform private.enqueue_job(row.workspace_id, 'generate_campaign', jsonb_build_object('campaign_id', campaign),
    'generate_campaign:' || campaign::text);
end;
$$;

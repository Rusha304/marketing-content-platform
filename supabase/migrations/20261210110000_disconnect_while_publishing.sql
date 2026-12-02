-- An owner cannot disconnect an account while a post is going out on it: the
-- run already holds its tokens, so the disconnect could not stop that post.
-- It is refused (account_busy) and can be done a moment later. A removal
-- Meta asks for still goes ahead; the post in flight finishes.
create or replace function public.disconnect_social_account(account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.social_accounts;
  queued record;
begin
  select * into row from public.social_accounts a where a.id = account for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.scheduled_posts s where s.social_account_id = account and s.status = 'publishing') then
    raise exception 'account_busy' using errcode = '22023';
  end if;
  update public.social_accounts a
  set status = 'disconnected', access_token_enc = null, refresh_token_enc = null, updated_at = now()
  where a.id = account;
  for queued in
    update public.scheduled_posts s set status = 'cancelled', updated_at = now()
    where s.social_account_id = account and s.status in ('scheduled', 'failed', 'needs_attention')
    returning s.id, s.post_variant_id
  loop
    update public.jobs j set status = 'done', finished_at = now()
    where j.dedupe_key = 'publish_post:' || queued.id::text and j.status = 'queued';
    perform private.sync_post_status(queued.post_variant_id);
  end loop;
  perform private.audit(row.workspace_id, uid, 'account.disconnected', 'social_account', account,
    jsonb_build_object('provider', row.provider, 'name', row.display_name));
end;
$$;

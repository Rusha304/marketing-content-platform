-- Meta tells the app when someone removes it from their Instagram or
-- Facebook account, or asks for their data to be deleted. Either way the
-- matching accounts are disconnected here: tokens deleted, queue cancelled.
-- Called only by the server after it has verified Meta's signature.
create function public.revoke_meta_accounts(meta_user text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  account record;
  queued record;
  count int := 0;
begin
  if meta_user is null or meta_user !~ '^[0-9]{1,30}$' then
    return 0;
  end if;
  for account in
    update public.social_accounts a
    set status = 'disconnected', access_token_enc = null, refresh_token_enc = null, updated_at = now()
    where a.provider in ('instagram', 'facebook') and a.status <> 'disconnected'
      and (a.external_id = meta_user or a.meta ->> 'igUserId' = meta_user or a.meta ->> 'userId' = meta_user)
    returning a.id, a.workspace_id, a.provider
  loop
    count := count + 1;
    for queued in
      update public.scheduled_posts s set status = 'cancelled', updated_at = now()
      where s.social_account_id = account.id and s.status in ('scheduled', 'failed', 'needs_attention')
      returning s.id, s.post_variant_id
    loop
      update public.jobs j set status = 'done', finished_at = now()
      where j.dedupe_key = 'publish_post:' || queued.id::text and j.status = 'queued';
      perform private.sync_post_status(queued.post_variant_id);
    end loop;
    perform private.audit(account.workspace_id, null, 'account.disconnected', 'social_account', account.id,
      jsonb_build_object('provider', account.provider, 'reason', 'removed_on_meta'));
  end loop;
  return count;
end;
$$;

revoke execute on function public.revoke_meta_accounts(text) from public, anon, authenticated;
grant execute on function public.revoke_meta_accounts(text) to service_role;

-- Fixes from the second publishing review.

-------------------------------------------------------------------------------
-- The busy checks lock what they check
-------------------------------------------------------------------------------

-- Locking the account's waiting and publishing rows first means a run that
-- claims one either waits and finds it cancelled, or has claimed it already
-- and makes the check refuse.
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
  perform 1 from public.scheduled_posts s
  where s.social_account_id = account and s.status in ('scheduled', 'publishing', 'failed', 'needs_attention')
  for update;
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

create or replace function public.reopen_post(post uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.post_variants;
  queued record;
begin
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('approved', 'scheduled', 'failed', 'published') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  perform 1 from public.scheduled_posts s
  where s.post_variant_id = post and s.status in ('scheduled', 'publishing', 'failed', 'needs_attention')
  for update;
  if exists (select 1 from public.scheduled_posts s where s.post_variant_id = post and s.status = 'publishing') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  for queued in
    update public.scheduled_posts s set status = 'cancelled', updated_at = now()
    where s.post_variant_id = post and s.status in ('scheduled', 'failed', 'needs_attention')
    returning s.id
  loop
    update public.jobs j set status = 'done', finished_at = now()
    where j.dedupe_key = 'publish_post:' || queued.id::text and j.status = 'queued';
    perform private.audit(row.workspace_id, uid, 'post.cancelled', 'scheduled_post', queued.id, jsonb_build_object('reason', 'reopened'));
  end loop;
  update public.post_variants p set status = 'draft', updated_at = now() where p.id = post;
  perform private.audit(row.workspace_id, uid, 'post.reopened', 'post_variant', post,
    jsonb_build_object('from', row.status, 'version_id', row.approved_version_id));
end;
$$;

-------------------------------------------------------------------------------
-- A data deletion request deletes, not only disconnects
-------------------------------------------------------------------------------

-- Which callback left the request: removing the app disconnects; asking for
-- deletion also wipes what identifies the person (names and Meta ids).
alter table public.meta_revocations
  add column kind text not null default 'deauthorize' check (kind in ('deauthorize', 'deletion'));

drop function public.receive_meta_revocation(text, text);
create function public.receive_meta_revocation(signed text, key text, request_kind text default 'deauthorize')
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1);
begin
  if coalesce(expected, '') <> '' and key is distinct from expected then
    return false;
  end if;
  if signed is null or char_length(signed) not between 10 and 4096 or request_kind not in ('deauthorize', 'deletion') then
    return false;
  end if;
  if (select count(*) from public.meta_revocations m where m.processed_at is null) >= 1000 then
    return false;
  end if;
  -- A deletion asked for after a removal (the usual order) is queued as its own request.
  insert into public.meta_revocations (signed_request, kind) values (signed, request_kind)
  on conflict ((md5(signed_request))) do update set kind = 'deletion', processed_at = null
  where excluded.kind = 'deletion' and public.meta_revocations.kind <> 'deletion';
  return true;
end;
$$;

revoke execute on function public.receive_meta_revocation(text, text, text) from public;
grant execute on function public.receive_meta_revocation(text, text, text) to anon, authenticated, service_role;

-- With wipe, the matching accounts (already disconnected ones too) also lose
-- their names, handles and Meta ids; the rows stay only so the history of
-- what was published keeps its shape.
drop function public.revoke_meta_accounts(text);
create function public.revoke_meta_accounts(meta_user text, wipe boolean default false)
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
    set status = 'disconnected', access_token_enc = null, refresh_token_enc = null, updated_at = now(),
      display_name = case when wipe then '' else a.display_name end,
      handle = case when wipe then null else a.handle end,
      meta = case when wipe then '{}'::jsonb else a.meta end,
      external_id = case when wipe then 'removed:' || a.id::text else a.external_id end
    where a.provider in ('instagram', 'facebook')
      and (wipe or a.status <> 'disconnected')
      and (
        (a.provider = 'instagram' and (a.external_id = meta_user or a.meta ->> 'igUserId' = meta_user or a.meta ->> 'tokenUserId' = meta_user))
        or a.meta ->> 'userId' = meta_user
      )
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
      jsonb_build_object('provider', account.provider, 'reason', case when wipe then 'deleted_on_meta' else 'removed_on_meta' end));
  end loop;
  return count;
end;
$$;

revoke execute on function public.revoke_meta_accounts(text, boolean) from public, anon, authenticated;
grant execute on function public.revoke_meta_accounts(text, boolean) to service_role;

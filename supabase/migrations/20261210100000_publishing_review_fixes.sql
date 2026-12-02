-- Fixes from the publishing review.

-------------------------------------------------------------------------------
-- The job claims its row before anything goes out
-------------------------------------------------------------------------------

-- Sets a due post to "publishing" in one statement, so a cancel, reopen,
-- disconnect or move that lands first wins, and one that lands later is
-- refused (none of them touch a row that is publishing). A row already
-- publishing is an earlier run's, picked up again. Returns no row when
-- there is nothing to publish now.
create function public.begin_publish(scheduled uuid)
returns setof public.scheduled_posts
language sql
security definer
set search_path = ''
as $$
  update public.scheduled_posts s
  set status = 'publishing', attempts = s.attempts + 1, updated_at = now()
  where s.id = scheduled
    and (s.status = 'publishing' or (s.status = 'scheduled' and s.scheduled_at <= now() + interval '5 seconds'))
  returning s.*;
$$;

revoke execute on function public.begin_publish(uuid) from public, anon, authenticated;
grant execute on function public.begin_publish(uuid) to service_role;

-------------------------------------------------------------------------------
-- A post whose publish job stopped for good is never left waiting
-------------------------------------------------------------------------------

-- A row still "scheduled" or "publishing" a quarter of an hour after its
-- time, with no job left to run it, was given up on by the runner (a crash
-- or timeout on every try). It fails with a reason and its author hears
-- about it; one whose final call may have gone out needs a person to check.
create function public.give_up_stuck_publishes()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  stuck record;
  count int := 0;
begin
  for stuck in
    update public.scheduled_posts s
    set status = case
          when s.status = 'publishing' and s.provider_state -> 'finalSent' = 'true'::jsonb then 'needs_attention'
          else 'failed'
        end::public.schedule_status,
        last_error = 'Publishing stopped unexpectedly and was not tried again.',
        error_code = 'stopped',
        updated_at = now()
    where s.status in ('scheduled', 'publishing')
      and s.scheduled_at < now() - interval '15 minutes'
      and not exists (
        select 1 from public.jobs j
        where j.dedupe_key = 'publish_post:' || s.id::text and j.status in ('queued', 'running')
      )
    returning s.id, s.workspace_id, s.post_variant_id, s.created_by, s.status
  loop
    count := count + 1;
    perform private.sync_post_status(stuck.post_variant_id);
    if stuck.created_by is not null then
      insert into public.notifications (workspace_id, user_id, kind, post_variant_id, campaign_id)
      select stuck.workspace_id, stuck.created_by,
        case when stuck.status = 'needs_attention' then 'needs_attention' else 'publish_failed' end::public.notification_kind,
        stuck.post_variant_id, p.campaign_id
      from public.post_variants p where p.id = stuck.post_variant_id;
    end if;
  end loop;
  return count;
end;
$$;

revoke execute on function public.give_up_stuck_publishes() from public, anon, authenticated;
grant execute on function public.give_up_stuck_publishes() to service_role;

-------------------------------------------------------------------------------
-- Retrying after "needs attention" keeps what lets a channel spot a duplicate
-------------------------------------------------------------------------------

-- The person checked and the post is not there, so the final call may be
-- sent again. Everything else in provider_state stays: Bluesky looks up the
-- record key it used before sending, and Instagram, with its list of ready
-- containers forgotten, checks each container again and stops if one was
-- already published.
create or replace function public.retry_scheduled_post(scheduled uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  row public.scheduled_posts;
begin
  select * into row from public.scheduled_posts s where s.id = scheduled for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('failed', 'needs_attention') then
    raise exception 'not_retryable' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.post_variants p where p.id = row.post_variant_id and p.approved_version_id = row.post_version_id
  ) then
    raise exception 'not_approved' using errcode = '22023';
  end if;
  update public.scheduled_posts s set status = 'scheduled', scheduled_at = now(), attempts = 0, last_error = null, error_code = null,
    provider_state = case
      when row.status = 'needs_attention' then s.provider_state - 'finalSent' - 'finished' - 'polls'
      else s.provider_state
    end,
    updated_at = now()
  where s.id = scheduled;
  perform private.enqueue_job(row.workspace_id, 'publish_post', jsonb_build_object('scheduled_post_id', scheduled),
    'publish_post:' || scheduled::text);
  perform private.sync_post_status(row.post_variant_id);
  perform private.audit(row.workspace_id, uid, 'post.publish_retried', 'scheduled_post', scheduled, '{}'::jsonb);
end;
$$;

-------------------------------------------------------------------------------
-- Meta's callbacks
-------------------------------------------------------------------------------

-- Facebook's callbacks name the person (their app-scoped user id), never a
-- Page, so Page rows now keep the id of the person who connected them
-- (meta.userId); Instagram rows are also matched on the id its token came
-- with (meta.tokenUserId).
create or replace function public.revoke_meta_accounts(meta_user text)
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
      jsonb_build_object('provider', account.provider, 'reason', 'removed_on_meta'));
  end loop;
  return count;
end;
$$;

-- The same request is queued once.
delete from public.meta_revocations a using public.meta_revocations b
where a.id > b.id and a.signed_request = b.signed_request;
create unique index meta_revocations_request_key on public.meta_revocations (md5(signed_request));

-- Only the app's own server may queue a request: it passes the cron secret,
-- which the deployed database holds in Vault (the job schedule needs it
-- anyway). A database without that secret (local development, CI) takes any
-- caller. Says whether the request is queued, so the route can tell Meta to
-- try again rather than confirm a deletion that was never recorded.
drop function public.receive_meta_revocation(text);
create function public.receive_meta_revocation(signed text, key text)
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
  if signed is null or char_length(signed) not between 10 and 4096 then
    return false;
  end if;
  if (select count(*) from public.meta_revocations m where m.processed_at is null) >= 1000 then
    return false;
  end if;
  insert into public.meta_revocations (signed_request) values (signed) on conflict do nothing;
  return true;
end;
$$;

revoke execute on function public.receive_meta_revocation(text, text) from public;
grant execute on function public.receive_meta_revocation(text, text) to anon, authenticated, service_role;

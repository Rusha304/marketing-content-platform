-- Meta's data-deletion request wipes an account (its id becomes 'removed:…')
-- and deletes its analytics items (M16). A post that was already on its way
-- out when the wipe came may still finish (M8), and the analytics migration's
-- backfill ran over posts of accounts wiped before it. Neither may bring an
-- item back for a wiped account. The account row is share-locked, so a wipe
-- running at the same moment is waited for and then seen.

create or replace function private.track_published(scheduled public.scheduled_posts)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.post_variants;
  account public.social_accounts;
  item uuid;
begin
  if scheduled.status <> 'published' or scheduled.external_post_id is null then
    return null;
  end if;
  select * into post from public.post_variants p where p.id = scheduled.post_variant_id;
  select * into account from public.social_accounts a
  where a.id = scheduled.social_account_id and a.workspace_id = scheduled.workspace_id
  for share;
  if post.id is null or account.id is null or account.external_id like 'removed:%' then
    return null;
  end if;
  insert into public.content_items (
    workspace_id, origin, social_account_id, provider, external_id, scheduled_post_id, post_variant_id, campaign_id,
    media_kind, caption, permalink, published_at, language, language_source,
    content_type, content_type_source, content_type_confidence
  ) values (
    scheduled.workspace_id, 'app_post', account.id, account.provider, left(scheduled.external_post_id, 300),
    scheduled.id, post.id, post.campaign_id,
    case when post.format = 'carousel' then 'carousel'::public.media_kind else 'image'::public.media_kind end,
    left(post.caption, 5000),
    case when scheduled.permalink ~ '^https?://' and char_length(scheduled.permalink) <= 2048 then scheduled.permalink end,
    coalesce(scheduled.published_at, now()),
    case when private.valid_language_tags(array[post.language]) then post.language end,
    case when private.valid_language_tags(array[post.language]) then 'campaign'::public.label_source end,
    post.content_type, post.content_type_source, post.content_type_confidence
  )
  -- An imported row with the same id is the same post: it becomes the app's.
  on conflict (workspace_id, provider, external_id) do update
    set origin = 'app_post', scheduled_post_id = excluded.scheduled_post_id, post_variant_id = excluded.post_variant_id,
        campaign_id = excluded.campaign_id
  returning id into item;
  return item;
end;
$$;

revoke execute on function private.track_published(public.scheduled_posts) from public;

-- What the backfill brought back for accounts wiped before it ran.
delete from public.content_items i
using public.social_accounts a
where a.id = i.social_account_id and a.external_id like 'removed:%';

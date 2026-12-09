-- Posts written by AI, read by a person before anything is designed.
--
-- A post is written, checked (the exact checks, then every sentence against
-- the facts, with the AI rewriting what they do not back) and then waits in
-- 'written' until the owner has read the campaign's posts and asked for them
-- to be designed. A workspace can skip the pause: its posts go straight on to
-- designing once checked.

-------------------------------------------------------------------------------
-- States
-------------------------------------------------------------------------------

alter table public.post_variants drop constraint post_variants_review_state_check;
alter table public.post_variants add constraint post_variants_review_state_check
  check (review_state in ('written', 'designing', 'awaiting_preview', 'reviewing', 'fixing', 'passed', 'attention'));

alter table public.campaigns drop constraint campaigns_stage_check;
alter table public.campaigns add constraint campaigns_stage_check
  check (stage in ('writing', 'written', 'designing', 'reviewing', 'polishing', 'ready'));

alter table public.post_variants
  -- When every sentence was last checked against the facts (null: not yet, or the words changed since).
  add column statements_checked_at timestamptz,
  -- Rewrites the AI has made for sentences the facts do not back. A person's
  -- own edit sets it to the limit (2), so their words are only ever flagged.
  add column statement_rounds smallint not null default 0 check (statement_rounds between 0 and 10);

alter table public.campaigns
  -- Copied from the workspace when the campaign starts writing, so a change
  -- of setting mid-run does not strand or rush its posts.
  add column pause_after_writing boolean not null default false,
  -- When a person asked for the written posts to be designed.
  add column written_released_at timestamptz;

-- On for new workspaces: posts are shown before they are designed.
alter table public.workspaces add column review_written_posts boolean not null default true;
grant update (review_written_posts) on public.workspaces to authenticated;

-------------------------------------------------------------------------------
-- The campaign takes the workspace's setting each time it starts writing
-------------------------------------------------------------------------------
-- A new campaign, a campaign written again and a failed one tried again all
-- write their posts afresh. A campaign that only waited for a model keeps
-- what it had, a release included.

create or replace function private.campaign_pause_setting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'generating' and (tg_op = 'INSERT' or old.status in ('draft', 'ready', 'failed')) then
    new.pause_after_writing := coalesce(
      (select w.review_written_posts from public.workspaces w where w.id = new.workspace_id), true);
    new.written_released_at := null;
  end if;
  return new;
end;
$$;

revoke execute on function private.campaign_pause_setting() from public, anon, authenticated;

create trigger campaigns_pause_setting
  before insert or update of status on public.campaigns
  for each row execute function private.campaign_pause_setting();

-------------------------------------------------------------------------------
-- Design these posts
-------------------------------------------------------------------------------
-- Releases the campaign's written posts to the designer. Posts still being
-- checked or rewritten go on by themselves once done (the jobs see
-- written_released_at). Ticking "skip this step next time" turns the pause
-- off for the workspace's later campaigns.

create or replace function public.design_written_posts(campaign uuid, skip_next_time boolean default false)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.campaigns;
  post record;
  released int := 0;
begin
  select * into target from public.campaigns c where c.id = campaign for update;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('generating', 'needs_model') then
    raise exception 'campaign_busy' using errcode = '22023';
  end if;

  update public.campaigns c set written_released_at = coalesce(c.written_released_at, now()), updated_at = now()
  where c.id = campaign;

  if skip_next_time then
    update public.workspaces w set review_written_posts = false where w.id = target.workspace_id and w.review_written_posts;
    if found then
      perform private.audit(target.workspace_id, uid, 'workspace.updated', 'workspace', target.workspace_id,
        jsonb_build_object('review_written_posts', false));
    end if;
  end if;

  for post in
    select p.id from public.post_variants p
    where p.campaign_id = campaign and p.review_state = 'written'
      and p.checked_at is not null and p.statements_checked_at is not null and not p.busy
    order by p.created_at
    for update
  loop
    update public.post_variants p set review_state = 'designing', updated_at = now() where p.id = post.id;
    perform private.enqueue_job(target.workspace_id, 'design_post',
      jsonb_build_object('post_id', post.id, 'campaign_id', campaign), 'design_post:' || post.id::text);
    released := released + 1;
  end loop;
  if released > 0 then
    update public.campaigns c set stage = 'designing' where c.id = campaign and c.stage in ('writing', 'written');
  end if;
  return released;
end;
$$;

revoke execute on function public.design_written_posts(uuid, boolean) from public, anon;
grant execute on function public.design_written_posts(uuid, boolean) to authenticated;

-------------------------------------------------------------------------------
-- Remove a sentence the facts do not back
-------------------------------------------------------------------------------
-- The sentence is cut from the caption, where the check found it, and the
-- post is checked again. A sentence anywhere else (the headline, a slide) is
-- rewritten by the AI instead, which the page asks for with rewrite_post.

create or replace function public.remove_statement(flag uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.flags;
  row public.post_variants;
  cut text;
begin
  select * into target from public.flags f where f.id = flag for update;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.kind <> 'unverified_claim' or coalesce(target.detail ->> 'kind', '') <> 'statement' or target.status <> 'open' then
    raise exception 'flag_not_closable' using errcode = '22023';
  end if;
  select * into row from public.post_variants p where p.id = target.post_variant_id for update;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  if row.busy or row.review_state not in ('written', 'passed', 'attention') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  if coalesce(target.detail ->> 'part', 'caption') <> 'caption' or position(target.field in row.caption) = 0 then
    raise exception 'cannot_remove' using errcode = '22023';
  end if;

  -- Cut it, then tidy what is left: no double spaces, no space at a line's
  -- start or end, no more than one empty line in a row.
  cut := replace(row.caption, target.field, '');
  cut := regexp_replace(cut, '[ \t]{2,}', ' ', 'g');
  cut := regexp_replace(cut, '[ \t]+\n', E'\n', 'g');
  cut := regexp_replace(cut, '\n[ \t]+', E'\n', 'g');
  cut := regexp_replace(cut, '\n{3,}', E'\n\n', 'g');
  cut := btrim(cut, E' \t\n');
  if cut = '' then
    raise exception 'cannot_remove' using errcode = '22023';
  end if;

  update public.post_variants p set
    caption = cut,
    -- The graphic's subline and badge came from the caption.
    image_text = p.image_text - array['subline', 'badge'],
    alt_text = null,
    shortened = true,
    checked_at = null,
    statements_checked_at = null,
    statement_rounds = greatest(p.statement_rounds, 2),
    updated_at = now()
  where p.id = row.id;
  update public.flags f set status = 'resolved', resolution_value = 'removed', resolved_by = uid, resolved_at = now() where f.id = flag;
  perform private.enqueue_job(row.workspace_id, 'check_post',
    jsonb_build_object('post_id', row.id, 'campaign_id', row.campaign_id), 'check_post:' || row.id::text);
end;
$$;

revoke execute on function public.remove_statement(uuid) from public, anon;
grant execute on function public.remove_statement(uuid) to authenticated;

-------------------------------------------------------------------------------
-- A written post can be edited and rewritten while it waits
-------------------------------------------------------------------------------
-- As before (20261231190000_pipeline_guards.sql), with 'written' allowed. A
-- written post's sentences are checked again after the edit; the person's own
-- words are only flagged, never rewritten by the AI.

create or replace function public.edit_post(
  post uuid,
  new_headline text,
  new_caption text,
  new_cta text,
  new_link text,
  new_hashtags text[],
  new_slides jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
  clean_link text := nullif(btrim(coalesce(new_link, '')), '');
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post for update;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- Busy too while the AI pipeline is still on it (designing, reviewing, polishing).
  if row.busy or row.review_state not in ('written', 'passed', 'attention') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  if char_length(coalesce(new_headline, '')) > 300
    or char_length(coalesce(new_caption, '')) > 5000
    or char_length(coalesce(new_cta, '')) > 120
    or char_length(coalesce(clean_link, '')) > 2048
    or (clean_link is not null and clean_link !~ '^https?://[^\s]+$')
    or coalesce(array_length(new_hashtags, 1), 0) > 30
    or exists (select 1 from unnest(coalesce(new_hashtags, '{}')) t where char_length(t) not between 1 and 100 or t ~ '[\s#]')
    or new_slides is null or jsonb_typeof(new_slides) <> 'array' or jsonb_array_length(new_slides) > 20
    or exists (
      select 1 from jsonb_array_elements(new_slides) s
      where jsonb_typeof(s) <> 'object'
        or (s ? 'headline' and (jsonb_typeof(s -> 'headline') <> 'string' or char_length(s ->> 'headline') > 300))
        or (s ? 'body' and (jsonb_typeof(s -> 'body') <> 'string' or char_length(s ->> 'body') > 1000))
        or exists (select 1 from jsonb_object_keys(s) k where k not in ('headline', 'body'))
    ) then
    raise exception 'invalid_post' using errcode = '22023';
  end if;

  -- The graphic follows the person's words: the AI's words for the graphic
  -- give way where the copy they came from changed (the headline, the button,
  -- and the subline and badge, which come from the caption). Typed text in
  -- the editor still wins over both.
  update public.post_variants p set
    headline = coalesce(new_headline, ''), caption = coalesce(new_caption, ''), cta = coalesce(new_cta, ''),
    link = clean_link, hashtags = coalesce(new_hashtags, '{}'), slides = new_slides,
    image_text = p.image_text
      - (case when p.headline is distinct from coalesce(new_headline, '') then array['headline'] else array[]::text[] end)
      - (case when p.cta is distinct from coalesce(new_cta, '') then array['cta'] else array[]::text[] end)
      - (case when p.caption is distinct from coalesce(new_caption, '') then array['subline', 'badge'] else array[]::text[] end),
    -- The description of the graphic was written for the old words.
    alt_text = case
      when p.headline is distinct from coalesce(new_headline, '') or p.caption is distinct from coalesce(new_caption, '')
        or p.cta is distinct from coalesce(new_cta, '') or p.slides is distinct from new_slides
      then null else p.alt_text end,
    shortened = true, checked_at = null,
    statements_checked_at = case when p.review_state = 'written' then null else p.statements_checked_at end,
    statement_rounds = case when p.review_state = 'written' then greatest(p.statement_rounds, 2) else p.statement_rounds end,
    updated_at = now()
  where p.id = post;
  -- Claims and limits found in the old copy are found again, or not, in the new.
  -- A written post's sentences are all checked again, so its open sentence flags go too.
  delete from public.flags f
  where f.post_variant_id = post and f.status = 'open'
    and (f.kind = 'over_limit'
      or (f.kind = 'unverified_claim' and (coalesce(f.detail ->> 'kind', '') <> 'statement' or row.review_state = 'written')));
  perform private.enqueue_job(row.workspace_id, 'check_post',
    jsonb_build_object('post_id', post, 'campaign_id', row.campaign_id), 'check_post:' || post::text);
  if exists (select 1 from public.campaigns c where c.id = row.campaign_id and c.status = 'ready') then
    perform private.enqueue_job(row.workspace_id, 'verify_claims',
      jsonb_build_object('campaign_id', row.campaign_id, 'language', row.language),
      'verify_claims:' || row.campaign_id::text || ':' || row.language);
  end if;
end;
$$;

create or replace function public.rewrite_post(post uuid, instruction text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.post_variants;
begin
  perform private.current_user_id();
  select * into row from public.post_variants p where p.id = post;
  if row.id is null or not private.has_role(row.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if row.status not in ('draft', 'changes_requested') then
    raise exception 'post_locked' using errcode = '22023';
  end if;
  -- The AI pipeline rewrites what its review finds; a person waits until it is
  -- done. A written post, waiting to be designed, may be rewritten.
  if row.review_state not in ('written', 'passed', 'attention') then
    raise exception 'post_busy' using errcode = '22023';
  end if;
  if char_length(coalesce(instruction, '')) > 300 then
    raise exception 'invalid_instruction' using errcode = '22023';
  end if;
  perform private.take_rate_limit('regenerate', 60, interval '1 hour');
  update public.post_variants p set busy = true where p.id = post;
  perform private.enqueue_job(row.workspace_id, 'rewrite_post',
    jsonb_build_object('post_id', post, 'campaign_id', row.campaign_id, 'instruction', coalesce(btrim(instruction), '')),
    'rewrite_post:' || post::text);
end;
$$;

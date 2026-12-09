-- One look per campaign, adjusted for the whole campaign at once.
--
-- A campaign's posts share one design (the first post's, at each post's own
-- size). A person can ask for one change to that look, and every post takes
-- it: a bigger logo or another layout (the first post is designed again and
-- the others take its design), or shorter or more playful words (every post
-- is rewritten, keeping its facts and the shared headline and graphic words).
-- The campaign runs again while this happens, and finishes as a normal run.

alter type public.job_type add value if not exists 'adjust_campaign_look';

alter table public.campaigns
  -- The adjustment being made, while the campaign runs again for it.
  add column adjusting text check (adjusting is null or adjusting in ('bigger_logo', 'another_layout', 'shorter', 'more_playful'));

-------------------------------------------------------------------------------
-- Adjust the campaign's look
-------------------------------------------------------------------------------
-- Only a finished campaign is adjusted: one still being written or designed
-- is busy. Posts sent for approval (or past it) are left as they are.

create or replace function public.adjust_campaign_look(campaign uuid, choice text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.campaigns;
  design boolean;
begin
  perform private.current_user_id();
  select * into target from public.campaigns c where c.id = campaign for update;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if choice is null or choice not in ('bigger_logo', 'another_layout', 'shorter', 'more_playful') then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;
  -- Still being written or designed (or adjusted), or not a finished campaign at all.
  if target.status <> 'ready' or target.adjusting is not null
    or exists (
      select 1 from public.post_variants p
      where p.campaign_id = campaign and p.status in ('draft', 'changes_requested')
        and (p.busy or p.review_state not in ('passed', 'attention'))
    ) then
    raise exception 'campaign_busy' using errcode = 'P0001';
  end if;
  perform private.take_rate_limit('regenerate', 60, interval '1 hour');

  design := choice in ('bigger_logo', 'another_layout');
  -- The posts it changes leave their finished state now, so the campaign
  -- cannot finish before the job has run, and a person waits for them.
  if design then
    update public.post_variants p
    set review_state = 'designing', review_round = 0, preview_token = null, preview_claimed_until = null, updated_at = now()
    where p.campaign_id = campaign and p.status in ('draft', 'changes_requested') and p.review_state in ('passed', 'attention');
  else
    update public.post_variants p
    set busy = true, updated_at = now()
    where p.campaign_id = campaign and p.status in ('draft', 'changes_requested') and p.review_state in ('passed', 'attention');
  end if;

  update public.campaigns c
  set status = 'generating', stage = case when design then 'designing' else 'polishing' end,
    adjusting = choice, error_code = null, error_params = '{}'::jsonb, updated_at = now()
  where c.id = campaign;
  -- Going back to generating clears what a fresh run writes anew (campaign_pause_setting);
  -- an adjustment keeps the campaign's options, its pick and its release.
  update public.campaigns c
  set options = target.options, chosen_option = target.chosen_option,
    written_released_at = target.written_released_at, pause_after_writing = target.pause_after_writing
  where c.id = campaign;

  perform private.enqueue_job(target.workspace_id, 'adjust_campaign_look',
    jsonb_build_object('campaign_id', campaign, 'choice', choice), 'adjust_campaign_look:' || campaign::text);
end;
$$;

revoke execute on function public.adjust_campaign_look(uuid, text) from public, anon;
grant execute on function public.adjust_campaign_look(uuid, text) to authenticated;

-------------------------------------------------------------------------------
-- An adjustment never fails its campaign
-------------------------------------------------------------------------------
-- A finished campaign being adjusted already has its posts: if a step gives
-- up (a job that crashed on its last attempt, say), the campaign goes back to
-- ready rather than failed, whose Retry would write it anew. Posts still
-- waiting for their words are freed, and posts waiting for the adjusted
-- design go back to their review with the design they have (as
-- abandonAdjustment does), rather than being designed anew by housekeeping.

create or replace function private.campaign_adjustment_never_fails()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'failed' and old.adjusting is not null then
    new.status := 'ready';
    new.stage := 'ready';
    new.adjusting := null;
    new.error_code := null;
    new.error_params := '{}'::jsonb;
    update public.post_variants p set busy = false
    where p.campaign_id = new.id and p.busy and p.review_state in ('passed', 'attention');
    update public.post_variants p
    set review_state = 'awaiting_preview', preview_token = null, preview_claimed_until = null, updated_at = now()
    where p.campaign_id = new.id and p.review_state = 'designing'
      and exists (select 1 from public.designs d where d.post_variant_id = p.id and d.scene ? 'art');
  end if;
  return new;
end;
$$;

revoke execute on function private.campaign_adjustment_never_fails() from public, anon, authenticated;

create trigger campaigns_adjustment_never_fails
  before update of status on public.campaigns
  for each row execute function private.campaign_adjustment_never_fails();

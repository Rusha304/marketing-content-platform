-- One post per campaign, picked from a few options.
--
-- Writing a campaign starts with a few options for its one post (different
-- angles on the same material). A person picks one, or, where the workspace
-- skips the step, the first is taken; the picked post is then written for
-- every channel and language, with the same headline and graphic words, and
-- designed once.

alter table public.campaigns
  -- The options written for the campaign's post, until one is picked.
  add column options jsonb check (options is null or (jsonb_typeof(options) = 'array' and pg_column_size(options) <= 200000)),
  -- Which option was picked (an index into options).
  add column chosen_option smallint check (chosen_option is null or chosen_option between 0 and 9);

-- Campaigns already waiting at the old "posts written" step, whose posts were
-- written without options, have nothing to pick from: they go on to design.
update public.campaigns c
set written_released_at = now()
where c.status in ('generating', 'needs_model') and c.pause_after_writing and c.written_released_at is null;

-- A campaign that starts writing afresh writes new options too.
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
    new.options := null;
    new.chosen_option := null;
  end if;
  return new;
end;
$$;

-------------------------------------------------------------------------------
-- Pick the campaign's post
-------------------------------------------------------------------------------
-- The picked option is written for every channel and language. Ticking
-- "skip this step next time" takes the first option on later campaigns.

create or replace function public.choose_campaign_option(campaign uuid, choice int, skip_next_time boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.campaigns;
begin
  select * into target from public.campaigns c where c.id = campaign for update;
  if target.id is null or not private.has_role(target.workspace_id, array['owner', 'editor']::public.workspace_role[]) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if target.status not in ('generating', 'needs_model') or target.chosen_option is not null or target.options is null then
    raise exception 'campaign_busy' using errcode = '22023';
  end if;
  if choice is null or choice < 0 or choice >= jsonb_array_length(target.options) then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;

  update public.campaigns c
  set chosen_option = choice, written_released_at = now(), stage = 'writing', updated_at = now()
  where c.id = campaign;

  if skip_next_time then
    update public.workspaces w set review_written_posts = false where w.id = target.workspace_id and w.review_written_posts;
    if found then
      perform private.audit(target.workspace_id, uid, 'workspace.updated', 'workspace', target.workspace_id,
        jsonb_build_object('review_written_posts', false));
    end if;
  end if;

  perform private.enqueue_job(target.workspace_id, 'generate_campaign',
    jsonb_build_object('campaign_id', campaign), 'generate_campaign:' || campaign::text);
end;
$$;

revoke execute on function public.choose_campaign_option(uuid, int, boolean) from public, anon;
grant execute on function public.choose_campaign_option(uuid, int, boolean) to authenticated;

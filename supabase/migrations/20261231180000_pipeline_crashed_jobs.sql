-- A job whose runner died on its last attempt is settled the way the job
-- runner settles a failure (lib/jobs/runner.ts markSubject), not by failing
-- whatever campaign its payload names:
--
-- - a step of the AI pipeline (design, review, polish) shows its post as it
--   is, for a person to look at, and has it checked again so the campaign can
--   finish; a crashed rewrite also has its post checked again;
-- - a failed check still fails a campaign being generated, as before;
-- - backgrounds are decoration no post waits for: they change nothing;
-- - a campaign suggestion stops being waited for.

create or replace function public.claim_jobs(batch int)
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  gone record;
  post uuid;
  campaign uuid;
begin
  for gone in
    update public.jobs j
    set status = 'failed', locked_at = null, finished_at = now(), rerun = false,
        last_error = 'The runner stopped before the last attempt finished'
    where j.status = 'running'
      and j.locked_at < now() - interval '10 minutes'
      and j.attempts >= j.max_attempts
    returning j.workspace_id, j.type, j.payload
  loop
    update public.sources s
    set status = 'failed', error = 'Processing failed. Try again later.', error_code = 'failed', error_params = '{}'
    where s.id::text = gone.payload ->> 'source_id' and s.workspace_id = gone.workspace_id;

    if gone.type = 'suggest_campaign' then
      update public.campaign_suggestions cs set status = 'failed'
      where cs.id::text = gone.payload ->> 'suggestion_id' and cs.workspace_id = gone.workspace_id and cs.status = 'pending';
    end if;

    continue when gone.type = 'generate_backgrounds';

    post := case when gone.payload ->> 'post_id' ~ '^[0-9a-f-]{36}$' then (gone.payload ->> 'post_id')::uuid end;
    campaign := case when gone.payload ->> 'campaign_id' ~ '^[0-9a-f-]{36}$' then (gone.payload ->> 'campaign_id')::uuid end;

    if post is not null then
      update public.post_variants p
      set busy = false, waiting_for_model = false, error_code = 'failed',
          review_state = case
            when gone.type in ('design_post', 'review_post', 'polish_post') and p.review_state not in ('passed', 'attention')
              then 'attention' else p.review_state end,
          revealed_at = case
            when gone.type in ('design_post', 'review_post', 'polish_post') and p.review_state not in ('passed', 'attention')
              then now() else p.revealed_at end,
          preview_token = case
            when gone.type in ('design_post', 'review_post', 'polish_post') then null else p.preview_token end,
          preview_claimed_until = case
            when gone.type in ('design_post', 'review_post', 'polish_post') then null else p.preview_claimed_until end
      where p.id = post and p.workspace_id = gone.workspace_id;
      if campaign is not null and gone.type in ('design_post', 'review_post', 'polish_post', 'rewrite_post') then
        perform private.enqueue_job(gone.workspace_id, 'check_post',
          jsonb_build_object('post_id', post, 'campaign_id', campaign), 'check_post:' || post::text);
      end if;
      continue when gone.type <> 'check_post';
    end if;

    if campaign is not null then
      update public.campaigns c
      set status = 'failed', error_code = 'failed', error_params = '{}'
      where c.id = campaign and c.workspace_id = gone.workspace_id
        and c.status in ('generating', 'needs_model');
    end if;
  end loop;

  return query
  update public.jobs j
  set status = 'running', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select q.id from public.jobs q
    where (q.status = 'queued' and q.run_at <= now())
       or (q.status = 'running' and q.locked_at < now() - interval '10 minutes' and q.attempts < q.max_attempts)
    order by q.run_at
    limit greatest(1, least(batch, 20))
    for update skip locked
  )
  returning j.*;
end;
$$;

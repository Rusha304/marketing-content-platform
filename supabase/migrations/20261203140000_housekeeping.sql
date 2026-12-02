-- Finished jobs are only useful for a while.
select cron.schedule(
  'jobs-cleanup',
  '41 3 * * *',
  $$ delete from public.jobs where status in ('done', 'failed') and finished_at < now() - interval '14 days' $$
);

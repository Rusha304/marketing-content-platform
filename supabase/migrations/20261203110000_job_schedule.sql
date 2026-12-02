-- Every minute the database calls the job runner. The URL and bearer secret
-- are read from Vault when the job runs, so nothing secret is stored here or
-- in cron.job. Without both secrets the call is skipped.
--
-- Hosted project: create the two secrets once in the SQL editor:
--   select vault.create_secret('<https://your-app>/api/jobs/tick', 'jobs_tick_url');
--   select vault.create_secret('<CRON_SECRET>', 'cron_secret');

select cron.schedule(
  'jobs-tick',
  '* * * * *',
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_tick_url'),
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
      ),
      timeout_milliseconds := 5000
    )
    where exists (select 1 from vault.decrypted_secrets where name = 'jobs_tick_url')
      and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret');
  $$
);

-- The scheduler keeps a row per run forever; a per-minute job adds 1,440 a
-- day. pg_net keeps responses for 6 hours on its own.
select cron.schedule(
  'cron-history-cleanup',
  '17 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$
);

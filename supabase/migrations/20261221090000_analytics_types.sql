-- M16: job types for analytics. Enum values go in their own migration, so the
-- next one can use them.
alter type public.job_type add value 'sync_account_media';
alter type public.job_type add value 'sync_metrics';
alter type public.job_type add value 'classify_content';

-- Job types for campaign generation. In their own migration: a value added to
-- an enum cannot be used in the transaction that adds it.
alter type public.job_type add value 'generate_campaign';
alter type public.job_type add value 'transcreate_campaign';
alter type public.job_type add value 'check_post';
alter type public.job_type add value 'rewrite_post';
alter type public.job_type add value 'verify_claims';

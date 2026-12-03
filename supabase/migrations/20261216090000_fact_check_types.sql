-- The job that checks extracted facts a second way. A value added to an enum
-- cannot be used in the transaction that adds it, so it has its own migration.

alter type public.job_type add value if not exists 'crosscheck_facts';

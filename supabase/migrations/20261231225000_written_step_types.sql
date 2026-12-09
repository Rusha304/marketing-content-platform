-- The check of each post's sentences against the business's facts, run after
-- writing and before designing. A value added to an enum cannot be used in the
-- transaction that adds it, so it comes in its own migration.

alter type public.job_type add value if not exists 'check_copy';

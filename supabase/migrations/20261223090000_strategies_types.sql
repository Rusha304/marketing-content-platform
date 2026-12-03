-- M17: the recommendation job. Enum values go in their own migration.
alter type public.job_type add value 'compute_recommendations';

-- New enum values for the AI pipeline. A value added to an enum cannot be used
-- in the transaction that adds it, so they come in their own migration.

alter type public.job_type add value if not exists 'design_post';
alter type public.job_type add value if not exists 'review_post';
alter type public.job_type add value if not exists 'polish_post';
alter type public.job_type add value if not exists 'analyze_brand';
alter type public.job_type add value if not exists 'generate_backgrounds';
alter type public.job_type add value if not exists 'suggest_campaign';

-- A post that mentions a detail the owner chose to leave out.
alter type public.flag_kind add value if not exists 'excluded_detail';
-- What the AI review could not fix on its own, for a person to look at.
alter type public.flag_kind add value if not exists 'review_issue';

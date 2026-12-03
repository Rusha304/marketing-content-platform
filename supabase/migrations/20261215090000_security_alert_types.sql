-- Added on its own: a value added to an enum cannot be used in the
-- transaction that adds it.

alter type public.job_type add value if not exists 'email_security_alerts';

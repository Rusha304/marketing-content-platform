-- Job and notification kinds publishing needs. In a migration of their own,
-- because a value added to an enum cannot be used in the transaction that
-- adds it.
alter type public.job_type add value 'publish_post';
alter type public.job_type add value 'refresh_token';
alter type public.notification_kind add value 'published';
alter type public.notification_kind add value 'publish_failed';
alter type public.notification_kind add value 'needs_attention';
alter type public.notification_kind add value 'account_needs_reconnect';

-- Types for the security log. Added on their own: a value added to an enum
-- cannot be used in the transaction that adds it.

alter type public.notification_kind add value if not exists 'security_alert';

create type public.security_event_kind as enum (
  'permission_denied',
  'approval_rule_denied',
  'sso_denied',
  'reauth_required',
  'session_ended',
  'member_suspended',
  'idp_revoked',
  'file_blocked',
  'url_blocked',
  'injection_suspected',
  'rate_limited'
);

create type public.security_severity as enum ('low', 'medium', 'high');

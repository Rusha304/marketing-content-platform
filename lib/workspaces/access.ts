/** Why access to a workspace was taken away, as public.my_access reports it. Anything else is a 404. */
export const BLOCKED_REASONS = [
  "suspended",
  "session_ended",
  "session_missing",
  "idp_revoked",
  "reauth_required",
  "sso_required",
  "provider_not_allowed",
  "domain_not_allowed",
  "tenant_not_allowed",
] as const;

export type BlockedReason = (typeof BLOCKED_REASONS)[number];

export function isBlockedReason(value: unknown): value is BlockedReason {
  return typeof value === "string" && (BLOCKED_REASONS as readonly string[]).includes(value);
}

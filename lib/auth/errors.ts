import type { AuthError } from "@supabase/supabase-js";

export type AuthFailure =
  | "invalidCredentials"
  | "emailNotConfirmed"
  | "userExists"
  | "weakPassword"
  | "invalidEmail"
  | "rateLimited";

/** Maps Supabase Auth error codes to message keys under `auth.errors`. */
export function authFailure(error: Pick<AuthError, "code" | "status">): AuthFailure | "unexpected" {
  switch (error.code) {
    case "invalid_credentials":
      return "invalidCredentials";
    case "email_not_confirmed":
      return "emailNotConfirmed";
    case "user_already_exists":
    case "email_exists":
      return "userExists";
    case "weak_password":
      return "weakPassword";
    case "email_address_invalid":
    case "validation_failed":
      return "invalidEmail";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "rateLimited";
  }
  if (error.status === 429) return "rateLimited";
  return "unexpected";
}

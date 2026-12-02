/** The reasons our database functions raise, mapped to message keys. */
export type DatabaseFailure =
  | "lastOwner"
  | "alreadyMember"
  | "notAllowed"
  | "invalidInvitation"
  | "notSignedIn"
  | "unexpected";

interface PostgrestLikeError {
  code?: string;
  message?: string;
}

export function databaseFailure(error: PostgrestLikeError): DatabaseFailure {
  switch (error.message) {
    case "last_owner":
      return "lastOwner";
    case "already_member":
      return "alreadyMember";
    case "invalid_invitation":
      return "invalidInvitation";
    case "not_signed_in":
      return "notSignedIn";
  }
  if (error.code === "42501") return "notAllowed";
  return "unexpected";
}

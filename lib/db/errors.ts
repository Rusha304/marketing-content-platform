/** The reasons our database functions raise, mapped to message keys. */
export type DatabaseFailure =
  | "lastOwner"
  | "alreadyMember"
  | "notAllowed"
  | "invalidInvitation"
  | "notSignedIn"
  | "invalid"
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
  // The database's idea of whitespace is wider than JavaScript's trim().
  if (error.code === "23514" && error.message?.includes("workspaces_name_not_blank")) {
    return "invalid";
  }
  return "unexpected";
}

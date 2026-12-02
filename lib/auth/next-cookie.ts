import "server-only";
import { cookies } from "next/headers";
import { safeNextPath } from "@/lib/validation";

/**
 * Where to go after an email link is opened. Kept in a short-lived cookie
 * because the link itself carries no destination; a link opened in another
 * browser simply lands on the default page.
 */
const NAME = "auth_next";

export async function rememberNext(next: string) {
  const path = safeNextPath(next, "");
  if (!path) return;
  (await cookies()).set(NAME, path, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    maxAge: 60 * 60,
  });
}

export async function takeNext(): Promise<string> {
  const store = await cookies();
  const value = safeNextPath(store.get(NAME)?.value, "");
  store.delete(NAME);
  return value;
}

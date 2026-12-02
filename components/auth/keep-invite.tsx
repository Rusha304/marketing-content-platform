"use client";

import { usePathname } from "next/navigation";

/** Inside a sign-out form: on an invite page, come back to it after signing in. */
export function KeepInvite() {
  const pathname = usePathname();
  return pathname.startsWith("/invite/") ? <input type="hidden" name="next" value={pathname} /> : null;
}

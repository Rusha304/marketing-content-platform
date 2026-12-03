// /api/jobs checks its own bearer secret.
const PUBLIC_PATHS = ["/login", "/signup", "/auth", "/privacy", "/api/health", "/api/jobs", "/api/meta"];

/** Pages a signed-out visitor may load. Every page still checks the user itself. */
export function isPublic(pathname: string) {
  // The landing page, and only it: "/" must not make every path public.
  if (pathname === "/") return true;
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

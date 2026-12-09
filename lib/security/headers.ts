/**
 * The browser-side defences: a Content-Security-Policy with a fresh nonce on
 * every page, and the usual hardening headers. Pure functions, so they are
 * unit tested without a server.
 */

/** Where the app sends people for sign-in and account connections (forms post, then redirect there). */
const SIGN_IN_ORIGINS = [
  "https://accounts.google.com",
  "https://login.microsoftonline.com",
  "https://www.facebook.com",
  "https://www.instagram.com",
  "https://api.instagram.com",
  "https://www.linkedin.com",
];

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** Where browser errors are reported, from a Sentry DSN; null when there is none or it is not a link. */
export function sentryOrigin(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    // The origin leaves out the key before the @.
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({
  nonce,
  supabaseUrl,
  dev,
  https = !dev,
  sentryDsn,
}: {
  nonce: string;
  supabaseUrl: string;
  dev: boolean;
  /** The site itself is served over https: then every request is upgraded too. */
  https?: boolean;
  /** The browser's Sentry DSN, when error tracking is on. */
  sentryDsn?: string;
}): string {
  const supabase = new URL(supabaseUrl).origin;
  const realtime = supabase.replace(/^http/, "ws");
  const sentry = sentryOrigin(sentryDsn);
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    // Only scripts the server stamped with this page's nonce, and what they load.
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])]],
    // Konva, Recharts and Sonner position things with inline styles.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", supabase]],
    ["font-src", ["'self'", "data:"]],
    ["media-src", ["'self'", "blob:", supabase]],
    ["connect-src", ["'self'", supabase, realtime, ...(sentry ? [sentry] : [])]],
    ["worker-src", ["'self'", "blob:"]],
    // Only a library PDF, shown on its file's page from a short-lived link to
    // the sources bucket.
    ["frame-src", [`${supabase}/storage/v1/object/sign/sources/`]],
    ["frame-ancestors", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'", supabase, ...SIGN_IN_ORIGINS]],
    ["manifest-src", ["'self'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
  return https && !dev ? `${policy}; upgrade-insecure-requests` : policy;
}

/** Headers for every response; HSTS only where the site is served over https. */
export function hardeningHeaders({ https }: { https: boolean }): [string, string][] {
  return [
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"],
    ["X-Frame-Options", "DENY"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
    ...(https ? ([["Strict-Transport-Security", "max-age=31536000; includeSubDomains"]] as [string, string][]) : []),
  ];
}

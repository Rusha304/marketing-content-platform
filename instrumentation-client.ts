import * as Sentry from "@sentry/nextjs";

// Errors in the browser go to Sentry only when NEXT_PUBLIC_SENTRY_DSN is set.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: 0,
    // Nobody's data leaves the app: no user details, cookies, headers, bodies or queries.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  });
}

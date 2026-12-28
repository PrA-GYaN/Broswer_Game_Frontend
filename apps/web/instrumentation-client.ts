/**
 * Error reporting for the website and the game client, which runs on its pages
 * (F1-T07, SRS §13). Off without a DSN, as in local development. Both values are
 * filled in at build time by next.config.ts.
 */
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  release: process.env.NEXT_PUBLIC_RELEASE || undefined,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "local",
  // Errors only. No traces, replays or personal data.
  tracesSampleRate: 0,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

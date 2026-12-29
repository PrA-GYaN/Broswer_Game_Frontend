/**
 * Error reporting for the website and the game client, which runs on its pages
 * (F1-T07, SRS §13). Off without a DSN, as in local development. Both values are
 * filled in at build time by next.config.ts.
 */
import { redactTokens } from "@arena/game-client/redact";
import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  release: process.env.NEXT_PUBLIC_RELEASE || undefined,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV || "local",
  // Errors only. No traces, replays or personal data.
  tracesSampleRate: 0,
  // The SDK of the game server has the game token in the address of its WebSocket.
  beforeSend(event) {
    if (event.message) event.message = redactTokens(event.message);
    for (const exception of event.exception?.values ?? []) if (exception.value) exception.value = redactTokens(exception.value);
    return event;
  },
  beforeBreadcrumb(breadcrumb) {
    if (breadcrumb.message) breadcrumb.message = redactTokens(breadcrumb.message);
    if (breadcrumb.data) breadcrumb.data = JSON.parse(redactTokens(JSON.stringify(breadcrumb.data))) as typeof breadcrumb.data;
    return breadcrumb;
  },
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

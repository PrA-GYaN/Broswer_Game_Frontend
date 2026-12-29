"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import "./globals.css";

/** The last resort when a page fails to render. Reports the error (F1-T07). */
export default function GlobalError({ error }: { error: unknown }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body>
        <title>Something went wrong · Project Arena</title>
        <main className="page">
          <h1>Something went wrong</h1>
          <p className="lead">The error has been reported. Reloading the page usually helps.</p>
          <button className="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}

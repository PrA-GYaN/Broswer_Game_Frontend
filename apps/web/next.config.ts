import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { parseEnv, webDeployEnvSchema } from "@arena/config/env";
import { gameServerHttpUrl } from "./lib/game-server-url";

/** Local settings live in the repository root, next to .env.example. Variables that are already set win. */
const rootEnv = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/**
 * Deployed builds (Vercel preview/production, or REQUIRE_DEPLOY_ENV=1) must have
 * their required variables set; otherwise the build, and so the deployment,
 * fails with an explicit configuration error (R85-03).
 */
const isDeployBuild = Boolean(process.env.VERCEL_ENV) || process.env.REQUIRE_DEPLOY_ENV === "1";
if (isDeployBuild && process.env.NEXT_PHASE !== "phase-development-server") {
  parseEnv(webDeployEnvSchema, "web");
}

const gameServerOrigin = gameServerHttpUrl(process.env.NEXT_PUBLIC_GAME_SERVER_URL);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // For instrumentation-client.ts. A Sentry DSN is public: it only allows sending events.
  env: {
    NEXT_PUBLIC_SENTRY_DSN: process.env.SENTRY_DSN ?? "",
    NEXT_PUBLIC_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV ?? "",
  },
  /**
   * Signing in with Google or GitHub needs cookies on this website's own domain, so its
   * requests go through here (F5-T06). `fallback`: only what the website doesn't have
   * itself, such as /api/health. Guests call the game server directly.
   */
  async rewrites() {
    return { beforeFiles: [], afterFiles: [], fallback: gameServerOrigin ? [{ source: "/api/:path*", destination: `${gameServerOrigin}/api/:path*` }] : [] };
  },
  async headers() {
    return [
      // Models and materials of the 3D mode, and the pages' pictures: a second visit needs no download, and a change arrives within a day.
      ...["/3d/:file*", "/art/:file*"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] })),
      {
        source: "/:path*",
        headers: [
          // HTTPS only (SEC-01, R40-05). Vercel already redirects HTTP to HTTPS.
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          ...(gameServerOrigin
            ? [{ key: "Link", value: `<${gameServerOrigin}>; rel=preconnect` }]
            : []),
        ],
      },
    ];
  },
};

/**
 * With SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT set, the build uploads its source
 * maps so that Sentry shows the original code. They are not left on the website.
 */
export default withSentryConfig(nextConfig, {
  silent: true,
  telemetry: false,
  release: { name: process.env.VERCEL_GIT_COMMIT_SHA },
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
});

/**
 * End-to-end harness (SRS §12). Runs against `next start` on :3000, started by
 * Playwright when E2E_START_SERVERS=1 (as in CI), or already running locally.
 * match.spec.ts also needs a game server, and runs with E2E_GAME_SERVER=1.
 */
import { defineConfig, devices } from "@playwright/test";

const WEB_URL = process.env.E2E_WEB_URL ?? "http://localhost:3000";
/** Draw with the real graphics card. CI has none, and Chromium then draws in software. */
const gpu = process.env.E2E_GPU === "1";
const startServer = process.env.E2E_START_SERVERS === "1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // Every page draws the arena, so more pages at once only make each other late.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: WEB_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Software drawing takes time per pixel and manages 2 frames per second at 1280 × 720.
        // A quarter of the resolution keeps the layout and leaves a sixteenth of the pixels.
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: gpu ? 1 : 0.25,
        launchOptions: gpu ? { args: ["--enable-gpu", "--use-angle=gl", "--ignore-gpu-blocklist"] } : {},
      },
    },
  ],
  webServer: startServer
    ? {
        command: "pnpm --filter @arena/web start",
        url: `${WEB_URL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      }
    : undefined,
});

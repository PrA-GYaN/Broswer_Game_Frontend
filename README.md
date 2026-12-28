# Project Arena: frontend

The browser side of Project Arena, a real-time multiplayer arena game: the Next.js website (deployed on Vercel) and the browser game client.

The game server, shared game rules and message formats live in the backend repository, [Broswer_Game_Backend](https://github.com/PrA-GYaN/Broswer_Game_Backend).

**Status:** Sprint F4 (backend Sprint 4): complete matches for 2 to 8 players in the browser, with prediction, interpolation, combat, the safe zone, pickups, results and reconnection. Bots, guest names and private rooms come with Sprint F5.

## Local development

Prerequisites: Node 26 (`.nvmrc`) and pnpm ≥ 8 (the repo pins pnpm 12 via `packageManager`).

```bash
pnpm install            # 1. dependencies
cp .env.example .env    # 2. local env (points at a local game server on :2567)
pnpm dev                # 3. website on http://localhost:3000
```

To play against a local game server, start it from the backend repository (`pnpm dev` there).

## Playing and testing

`/play` joins the public arena. A match needs 2 players, so open it in two windows. WASD moves, the mouse aims and fires, Space dashes and Shift shields.

| In the URL | What it does |
|---|---|
| `?rtt=150&jitter=30&stall=2` | Simulates a poor connection: 150 ms more round trip, ±30 ms jitter, 2 % of messages stalled. Nothing is ever dropped or reordered |
| `?interp=200` | Draws other players this many ms in the past (default 120) |
| `?debug=1` | Opens the debug overlay. The key below Esc toggles it |

How it all works is in [docs/netcode.md](docs/netcode.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm type-check` | ESLint and `tsc` across every package |
| `pnpm test` | Unit tests |
| `pnpm build` | Build everything |
| `pnpm e2e` | Playwright tests of the website on :3000 (`E2E_START_SERVERS=1` starts a built one itself). `E2E_GAME_SERVER=1` adds real matches between two browsers and needs a game server; `E2E_GPU=1` draws them with your graphics card |
| `pnpm audit` | Audit production dependencies |

## Repository layout

```
apps/web/              Next.js website (Vercel)
packages/game-client/  browser game: rendering, input, prediction, interpolation
docs/netcode.md        how the client hides latency
packages/config/       shared TypeScript, lint and environment-check config
```

## Deployment

Vercel deploys from this repository (root directory `apps/web`). Every pull request gets a preview, and `main` deploys to production. `NEXT_PUBLIC_GAME_SERVER_URL` must be set to the game server's `wss://` address for both Production and Preview, or the build stops with a configuration error.

Errors in the browser are reported to Sentry when `SENTRY_DSN` is set, tagged with the deployed commit. With `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` the build also uploads its source maps.

### Updating the shared packages

`game-client` uses `@pragyan0000/arena-protocol` and `@pragyan0000/arena-game-core`, published by the backend. Update both together. A new `PROTOCOL_VERSION` needs the matching game server: an older or newer one refuses the page and asks the player to refresh.

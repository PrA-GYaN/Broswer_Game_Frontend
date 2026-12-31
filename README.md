# Project Arena: frontend

The browser side of Project Arena, a real-time multiplayer arena game: the Next.js website (deployed on Vercel) and the browser game client.

The game server, shared game rules and message formats live in the backend repository, [Broswer_Game_Backend](https://github.com/PrA-GYaN/Broswer_Game_Backend).

**Status:** Sprint F10 (backend Sprint 10): there are two modes, 3D in first person, which is offered first, and Classic, seen from above. 3D has two maps, Arena and Citadel, and guns that hit at once. Before a match, each player picks one of four guns, or in Classic the laser. A visitor is a guest with a name of their choice, plays complete matches with other players and labelled bots, and can invite friends to a private room. Guests who sign in with Google or GitHub keep their matches and rating. Sign-in is built, but hidden until the providers are set up.

## Local development

Prerequisites: Node 26 (`.nvmrc`) and pnpm ≥ 8 (the repo pins pnpm 12 via `packageManager`).

```bash
pnpm install            # 1. dependencies
cp .env.example .env    # 2. local env (points at a local game server on :2567)
pnpm dev                # 3. website on http://localhost:3000
```

To play against a local game server, start it from the backend repository (its README says how). Its `ALLOWED_ORIGINS` must have the address of the website.

## Playing and testing

`/play` starts with a lobby: choose a name, a mode and a weapon, then the public arena, a new private room, or the code of one. Bots fill the public arena, so one player is enough. A room code knows its own mode.

- **3D:** click "Take control" to give the game the mouse, and press Esc to get it back. The mouse looks around and fires, and its right button holds up the sniper's scope. WASD moves, Space jumps, R reloads and E uses doors. The crosshair shows how far a shot can stray: stand still to shoot straight. It needs WebGL 2. The server draws the map of a public match, and the host of a private room can pick one.
- **Classic:** WASD moves, the mouse aims and fires, Space dashes, Shift shields (laser only) and R reloads (guns only).

The button at the bottom right switches the sound off.

| In the URL | What it does |
|---|---|
| `?room=ABC234` | Joins this private room. A player who has already chosen a name and a weapon goes straight in |
| `?rtt=150&jitter=30&stall=2` | Simulates a poor connection: 150 ms more round trip, ±30 ms jitter, 2 % of messages stalled. Nothing is ever dropped or reordered |
| `?interp=200` | Draws other players this many ms in the past (by default 120, and up to 200 when the server sends unevenly) |
| `?debug=1` | Opens the debug overlay. The key below Esc toggles it |

How it all works is in [docs/netcode.md](docs/netcode.md).

## Players and access

`packages/game-client/src/access` keeps the player's session and game tokens; the pages only ask it to change the name or to join.

- A visitor becomes a guest when they open the site. Their session token is in the browser's storage (`arena.player`), and guests call the game server directly.
- Every join needs a game token, which lasts 5 minutes and is kept in memory only. It is renewed 30 s before it expires, after a change of name, and once if the server refuses it. Coming back after a lost connection needs none.
- An account signed in with Google or GitHub has a cookie on the website's own domain instead, so its requests go through the website, which forwards `/api/*` to the game server (`next.config.ts`). To show the buttons, set up the providers on the game server, then set `NEXT_PUBLIC_SIGN_IN_PROVIDERS=google,github`.
- A guest who signs in is named to the server with their session token, so their matches, rating and bans move to the account. The guest is gone afterwards, also in other tabs, which then go on as the account.
- Tokens don't belong in logs, URLs or error reports. The one exception is the Colyseus SDK, which puts the game token in the address of its WebSocket; `redactTokens` takes it out of Sentry events.

## Pages

| Page | What it shows |
|---|---|
| `/` | How many people are playing (without bots) and the top 10 of the 3D mode |
| `/leaderboard?mode=ffa&period=weekly&page=2` | Of one mode, `fps` (3D) or `ffa` (Classic): by rating of all time (`global`), or by this week's points. Accounts only |
| `/u/<username>` | An account's rating in each mode, stats and matches |
| `/match/<id>` | One finished match. The results of a match link to it |

Browsers ask the game server for this data themselves (`packages/game-client/src/access/ReadApi.ts`): it limits requests per address, and all visitors would share the website's.

## Commands

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm type-check` | ESLint and `tsc` across every package |
| `pnpm test` | Unit tests |
| `pnpm build` | Build everything |
| `pnpm e2e` | Playwright tests of the website on :3000 (`E2E_START_SERVERS=1` starts a built one itself). `E2E_GAME_SERVER=1` adds real matches and needs a game server with `RATE_LIMIT_SIGN_IN_PER_MIN` and `RATE_LIMIT_JOIN_PER_MIN` raised to 1000, since every page is a new guest; `E2E_FAKE_GITHUB=1` adds signing in, and needs a website built with `NEXT_PUBLIC_SIGN_IN_PROVIDERS=github` and a game server that runs with the backend's `apps/game-server/e2e/fake-github.mjs`, as in CI; `E2E_GPU=1` draws them with your graphics card |
| `pnpm audit` | Audit production dependencies |

## Repository layout

```
apps/web/              Next.js website (Vercel)
packages/game-client/  browser game: rendering, input, prediction, interpolation
                       src/fps is the 3D mode, with an entry point of its own
                       (its models and materials are in apps/web/public/3d, all public domain)
                       src/guide has the guns' numbers and the maps' names for the pages
docs/netcode.md        how the client hides latency
packages/config/       shared TypeScript, lint and environment-check config
```

## Deployment

Vercel deploys from this repository (root directory `apps/web`). Every pull request gets a preview, and `main` deploys to production. `NEXT_PUBLIC_GAME_SERVER_URL` must be set to the game server's `wss://` address for both Production and Preview, or the build stops with a configuration error. The game server only accepts the websites in its `ALLOWED_ORIGINS`, so a preview shows its pages but can't join a match.

Errors in the browser are reported to Sentry when `SENTRY_DSN` is set, tagged with the deployed commit. With `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` the build also uploads its source maps.

### Updating the shared packages

`game-client` uses `@pragyan0000/arena-protocol` and `@pragyan0000/arena-game-core`, published by the backend. Update both together. A new `PROTOCOL_VERSION` needs the matching game server: an older or newer one refuses the page and asks the player to refresh.

# Project Arena: frontend

The browser side of Project Arena, a real-time multiplayer arena game: the Next.js website (deployed on Vercel) and the browser game client.

The game server, shared game rules and message formats live in the backend repository, [Broswer_Game_Backend](https://github.com/PrA-GYaN/Broswer_Game_Backend).

**Status:** Sprint 0: the website is live. The game arrives in later sprints.

## Local development

Prerequisites: Node 26 (`.nvmrc`) and pnpm ≥ 8 (the repo pins pnpm 12 via `packageManager`).

```bash
pnpm install            # 1. dependencies
cp .env.example .env    # 2. local env (points at a local game server on :2567)
pnpm dev                # 3. website on http://localhost:3000
```

To play against a local game server, start it from the backend repository (`pnpm dev` there).

## Commands

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm type-check` | ESLint and `tsc` across every package |
| `pnpm test` | Unit tests |
| `pnpm build` | Build everything |
| `pnpm e2e` | Playwright smoke tests (`E2E_START_SERVERS=1` starts the website itself) |
| `pnpm audit` | Audit production dependencies |

## Repository layout

```
apps/web/              Next.js website (Vercel)
packages/game-client/  browser game: rendering, input, prediction, interpolation
packages/config/       shared TypeScript, lint and environment-check config
```

## Deployment

Vercel deploys from this repository (root directory `apps/web`). Every pull request gets a preview, and `main` deploys to production. `NEXT_PUBLIC_GAME_SERVER_URL` must be set to the game server's `wss://` address for both Production and Preview, or the build stops with a configuration error.

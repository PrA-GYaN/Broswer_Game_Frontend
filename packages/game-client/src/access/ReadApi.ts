/**
 * What the game server tells everyone: leaderboards, profiles, matches and how many are
 * playing (F6-T01 to F6-T04). Asked by the browser itself, since the server limits
 * requests per address and all visitors would share the website's.
 */
import {
  leaderboardResponseSchema,
  matchDetailSchema,
  matchHistoryResponseSchema,
  matchIdSchema,
  profileResponseSchema,
  statsResponseSchema,
  usernameSchema,
  type GameMode,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type MatchDetail,
  type MatchHistoryResponse,
  type ProfileResponse,
  type StatsResponse,
} from "@pragyan0000/arena-protocol";
import { accepted, request } from "./http.js";
import { RefusedError } from "./refusal.js";

export interface ReadApiOptions {
  /** http:// or https:// origin of the game server. */
  readonly gameServer: string;
  readonly fetch?: typeof fetch;
}

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** Every method rejects with a RefusedError. Its reason is `not_found` for an unknown player or match. */
export class ReadApi {
  readonly #gameServer: string;
  readonly #fetch: typeof fetch;

  constructor({ gameServer, fetch: send = (...args) => globalThis.fetch(...args) }: ReadApiOptions) {
    this.#gameServer = gameServer;
    this.#fetch = send;
  }

  /** `page` counts from 1. */
  leaderboard({ mode, period, page = 1, limit }: { mode: GameMode; period: LeaderboardPeriod; page?: number; limit?: number }): Promise<LeaderboardResponse> {
    const query = new URLSearchParams({ mode, period, page: String(page), ...(limit !== undefined && { limit: String(limit) }) });
    return this.#get(`/api/leaderboard?${query}`, leaderboardResponseSchema);
  }

  async profile(username: string): Promise<ProfileResponse> {
    return this.#get(`/api/users/${valid(usernameSchema, username)}`, profileResponseSchema);
  }

  /** Newest first. `cursor` is the `nextCursor` of the page before. */
  async matches(username: string, cursor?: string): Promise<MatchHistoryResponse> {
    const query = cursor === undefined ? "" : `?${new URLSearchParams({ cursor })}`;
    return this.#get(`/api/users/${valid(usernameSchema, username)}/matches${query}`, matchHistoryResponseSchema);
  }

  async match(id: string): Promise<MatchDetail> {
    return this.#get(`/api/matches/${valid(matchIdSchema, id)}`, matchDetailSchema);
  }

  stats(): Promise<StatsResponse> {
    return this.#get("/api/stats", statsResponseSchema);
  }

  async #get<T>(path: string, schema: Schema<T>): Promise<T> {
    const body = await accepted(await request(this.#fetch, `${this.#gameServer}${path}`, { credentials: "omit" }));
    const parsed = schema.safeParse(body);
    // The server has changed since this page was built.
    if (!parsed.success) throw new RefusedError({ reason: "outdated" });
    return parsed.data;
  }
}

/** For a part of an address that can't name anything, there is nothing to ask the server. */
function valid(schema: Schema<string>, value: string): string {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RefusedError({ reason: "not_found" });
  return parsed.data;
}

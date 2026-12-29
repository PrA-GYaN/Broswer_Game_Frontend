/** Leaderboards, profiles, matches and stats from the game server (F6-T01 to F6-T04). */
import { describe, expect, it } from "vitest";
import { ReadApi } from "../src/access/ReadApi.js";
import { refusalOfJoin } from "../src/access/refusal.js";

const SERVER = "https://game.example";
const MATCH_ID = "0190a000-0000-7000-8000-000000000000";

function setup(answer: () => Response | Promise<Response>) {
  const calls: string[] = [];
  const send = (async (url: string, init?: RequestInit) => {
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    calls.push(url.replace(SERVER, ""));
    return answer();
  }) as typeof fetch;
  return { calls, api: new ReadApi({ gameServer: SERVER, fetch: send }) };
}

describe("ReadApi", () => {
  it("asks for one page of a leaderboard", async () => {
    const board = { mode: "ffa", period: "weekly", page: 2, limit: 20, total: 21, entries: [{ rank: 21, username: "ada-123456", name: "Ada", score: 7 }] };
    const { calls, api } = setup(() => Response.json(board));
    expect(await api.leaderboard({ mode: "ffa", period: "weekly", page: 2 })).toEqual(board);
    await api.leaderboard({ mode: "fps", period: "global", limit: 10 });
    expect(calls).toEqual(["/api/leaderboard?mode=ffa&period=weekly&page=2", "/api/leaderboard?mode=fps&period=global&page=1&limit=10"]);
  });

  it("goes on after the cursor in a match history, and takes a username in any case", async () => {
    const { calls, api } = setup(() => Response.json({ matches: [], nextCursor: null }));
    await api.matches("Ada-123456");
    await api.matches("ada-123456", MATCH_ID);
    expect(calls).toEqual(["/api/users/ada-123456/matches", `/api/users/ada-123456/matches?cursor=${MATCH_ID}`]);
  });

  it("knows by itself that some addresses lead nowhere", async () => {
    const { calls, api } = setup(() => Response.json({}));
    for (const asked of [api.profile("../stats"), api.profile("no spaces"), api.matches(""), api.match("7"), api.match(`${MATCH_ID}/x`)]) {
      await expect(asked).rejects.toMatchObject({ refusal: { reason: "not_found" } });
    }
    expect(calls).toEqual([]);
  });

  it.each([
    [404, { error: "not_found", message: "There is no match with this id." }, "not_found"],
    [429, { error: "rate_limited", message: "Too many requests." }, "rate_limited"],
    [503, { error: "unavailable", message: "Later." }, "unavailable"],
  ])("reports a %i", async (status, body, reason) => {
    await expect(setup(() => Response.json(body, { status })).api.match(MATCH_ID)).rejects.toMatchObject({ refusal: { reason, message: body.message } });
  });

  it("says so when there is no answer, or one this page doesn't understand", async () => {
    await expect(setup(() => Promise.reject(new TypeError("Failed to fetch"))).api.stats()).rejects.toMatchObject({ refusal: { reason: "unreachable" } });
    await expect(setup(() => Response.json({ players: 3 })).api.stats()).rejects.toMatchObject({ refusal: { reason: "outdated" } });
  });
});

describe("refusalOfJoin", () => {
  it("knows a player who is in the room already", () => {
    expect(refusalOfJoin({ code: 423, message: "You are in this room already, maybe in another tab." }).reason).toBe("already_in_room");
  });
});

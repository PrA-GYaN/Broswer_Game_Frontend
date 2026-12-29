/** What happens when a room doesn't let the player in (F5-T05, F5-T07, F5-T08). */
import {
  ACCESS_UNAVAILABLE_CODE,
  ARENA_ROOM,
  BANNED_CODE,
  BULLET_END_MESSAGE,
  BULLET_START_MESSAGE,
  GAME_TOKEN_REJECTED_CODE,
  MATCH_STARTED_CODE,
  MATCH_SUMMARY_MESSAGE,
  PRIVATE_ARENA_ROOM,
  PROTOCOL_MISMATCH_CODE,
  PROTOCOL_VERSION,
  ROOM_CODE_REJECTED_CODE,
  type Weapon,
} from "@pragyan0000/arena-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JoinAccess } from "../src/access/PlayerAccess.js";
import { RefusedError } from "../src/access/refusal.js";
import { ArenaConnection, type JoinTarget } from "../src/net/ArenaConnection.js";
import { CLASSIC_WIRE } from "../src/net/wire.js";

/** The rooms refuse with these codes, one after the other, and then keep to the last. */
function join(target: JoinTarget, codes: ReadonlyArray<number | undefined>, access: Partial<JoinAccess> = {}, weapon: Weapon = "laser") {
  const calls: Array<{ method: string; room: string; options: unknown; token: string }> = [];
  let tokens = 0;
  const auth = { token: "" };
  const refuse = (method: string) => async (room: string, options: unknown) => {
    calls.push({ method, room, options, token: auth.token });
    const code = codes[Math.min(calls.length, codes.length) - 1];
    throw Object.assign(new Error("The server's reason."), { code });
  };
  const sdk = { auth, joinOrCreate: refuse("joinOrCreate"), create: refuse("create"), joinById: refuse("joinById") };
  const connection = new ArenaConnection(
    sdk as unknown as ConstructorParameters<typeof ArenaConnection>[0],
    { gameToken: async () => `token-${tokens}`, renewGameToken: async () => `token-${++tokens}`, findRoom: async () => ({ roomId: "room-1", mode: "ffa" }), ...access },
    { rttMs: 0, jitterMs: 0, stallPercent: 0 },
    CLASSIC_WIRE,
    {} as ConstructorParameters<typeof ArenaConnection>[4],
  );
  return { calls, connection, joined: connection.join(target, weapon) };
}
const PUBLIC: JoinTarget = { kind: "public" };
const CODE: JoinTarget = { kind: "code", code: "ABC234" };

describe("which room, and with which weapon", () => {
  it("joins the public arena, hosts a private room, or joins one by its code", async () => {
    const attempts = [join(PUBLIC, [403], {}, "sniper"), join({ kind: "host", bots: true }, [403], {}, "smg"), join(CODE, [403])];
    await Promise.allSettled(attempts.map(({ joined }) => joined));
    expect(attempts.map(({ calls }) => calls)).toEqual([
      [{ method: "joinOrCreate", room: ARENA_ROOM, options: { protocolVersion: PROTOCOL_VERSION, mode: "ffa", weapon: "sniper" }, token: "token-0" }],
      [{ method: "create", room: PRIVATE_ARENA_ROOM, options: { protocolVersion: PROTOCOL_VERSION, mode: "ffa", bots: true, weapon: "smg" }, token: "token-0" }],
      [{ method: "joinById", room: "room-1", options: { protocolVersion: PROTOCOL_VERSION, code: "ABC234", weapon: "laser" }, token: "token-0" }],
    ]);
  });
});

describe("refusals", () => {
  it("gets a new token when the last one was refused, and tries again once", async () => {
    const { calls, joined } = join(PUBLIC, [GAME_TOKEN_REJECTED_CODE]);
    await expect(joined).rejects.toMatchObject({ refusal: { reason: "unauthorized" } });
    expect(calls.map(({ token }) => token)).toEqual(["token-0", "token-1"]);
  });

  it("does the same when the token is refused while looking up a room code", async () => {
    let asked = 0;
    const findRoom = async () => {
      if (asked++ === 0) throw new RefusedError({ reason: "unauthorized" });
      return { roomId: "room-1", mode: "ffa" };
    };
    const { calls, joined } = join(CODE, [BANNED_CODE], { findRoom });
    await expect(joined).rejects.toMatchObject({ refusal: { reason: "banned" } });
    expect(calls).toMatchObject([{ method: "joinById", token: "token-1" }]);
  });

  it("looks for another public room when the match has just started, but not for another private one", async () => {
    const open = join(PUBLIC, [MATCH_STARTED_CODE]);
    await expect(open.joined).rejects.toMatchObject({ refusal: { reason: "room_started" } });
    expect(open.calls).toHaveLength(3);
    const closed = join(CODE, [MATCH_STARTED_CODE]);
    await expect(closed.joined).rejects.toMatchObject({ refusal: { reason: "room_started" } });
    expect(closed.calls).toHaveLength(1);
  });

  it.each([
    [BANNED_CODE, { reason: "banned", message: "The server's reason." }],
    [ROOM_CODE_REJECTED_CODE, { reason: "code_unknown", message: "The server's reason." }],
    [PROTOCOL_MISMATCH_CODE, { reason: "outdated", message: "The server's reason." }],
    [429, { reason: "rate_limited", message: "The server's reason." }],
    [ACCESS_UNAVAILABLE_CODE, { reason: "unavailable", message: "The server's reason." }],
    [522, { reason: "room_closed" }],
    [undefined, { reason: "unreachable" }],
  ])("doesn't try again after %s", async (code, refusal) => {
    const { calls, joined } = join(CODE, [code]);
    await expect(joined).rejects.toMatchObject({ refusal });
    expect(calls).toHaveLength(1);
  });

  it("doesn't join at all without a token", async () => {
    const gameToken = () => Promise.reject(new RefusedError({ reason: "banned", message: "This player is banned." }));
    const { calls, joined } = join(PUBLIC, [403], { gameToken });
    await expect(joined).rejects.toMatchObject({ refusal: { reason: "banned", message: "This player is banned." } });
    expect(calls).toEqual([]);
  });

  it("stops trying once the player has left the page", async () => {
    const { calls, connection, joined } = join(PUBLIC, [MATCH_STARTED_CODE]);
    connection.dispose();
    await expect(joined).rejects.toThrow();
    expect(calls.length).toBeLessThanOrEqual(1);
  });
});

describe("in the room", () => {
  afterEach(() => vi.useRealTimers());

  /** A room that lets the player in, with its events and the pings it was asked for. */
  async function enter() {
    vi.useFakeTimers();
    const on: Record<string, (arg?: unknown) => void> = {};
    const pings: Array<(ms: number) => void> = [];
    const listen = (name: string) => (handler: (arg?: unknown) => void) => void (on[name] = handler);
    const room = {
      sessionId: "me",
      reconnection: {},
      connection: { isOpen: true, close: () => undefined, transport: { send: () => undefined }, events: {} },
      onMessage: (type: string, handler: (arg?: unknown) => void) => void (on[type] = handler),
      onStateChange: listen("state"),
      onDrop: listen("drop"),
      onReconnect: listen("reconnect"),
      onLeave: listen("leave"),
      onError: listen("error"),
      ping: (done: (ms: number) => void) => void pings.push(done),
      leave: async () => 4000,
    };
    const gameToken = vi.fn(async () => "token");
    const events = Object.fromEntries(["sent", "received", "joined", "state", "summary", "bulletsStarted", "bulletsEnded", "rtt", "dropped", "reconnected", "left"].map((name) => [name, vi.fn()]));
    const connection = new ArenaConnection(
      { auth: { token: "" }, joinOrCreate: async () => room } as unknown as ConstructorParameters<typeof ArenaConnection>[0],
      { gameToken, renewGameToken: gameToken, findRoom: async () => ({ roomId: "room-1", mode: "ffa" }) },
      { rttMs: 0, jitterMs: 0, stallPercent: 0 },
      CLASSIC_WIRE,
      events as unknown as ConstructorParameters<typeof ArenaConnection>[4],
    );
    await connection.join(PUBLIC, "laser");
    return { on, pings, events, gameToken, connection };
  }

  it("sends the next ping only once the last one is answered, or lost with its connection", async () => {
    const { on, pings, events, connection } = await enter();
    vi.advanceTimersByTime(3000);
    expect(pings).toHaveLength(1);
    pings[0]!(1400);
    expect(events["rtt"]).toHaveBeenCalledWith(1400);
    vi.advanceTimersByTime(1000);
    expect(pings).toHaveLength(2);
    on["drop"]!();
    on["reconnect"]!();
    vi.advanceTimersByTime(1000);
    expect(pings).toHaveLength(3);
    connection.dispose();
  });

  it("comes back to a held slot without a new token", async () => {
    const { on, events, gameToken, connection } = await enter();
    on["drop"]!();
    on["reconnect"]!();
    expect(events["reconnected"]).toHaveBeenCalledOnce();
    expect(gameToken).toHaveBeenCalledOnce();
    connection.dispose();
  });

  it("passes on the bullets that start and end", async () => {
    const { on, events, connection } = await enter();
    const started = [{ id: 1, shooterId: "foe", weapon: "smg", x: 1, y: 2, angle: 0.5, tick: 100, headStart: 3 }];
    on[BULLET_START_MESSAGE]!(started);
    expect(events["bulletsStarted"]).toHaveBeenCalledWith(started);
    const ended = [{ id: 1, tick: 104, reason: "hit", x: 120, y: 2, targetId: "me" }];
    on[BULLET_END_MESSAGE]!(ended);
    expect(events["bulletsEnded"]).toHaveBeenCalledWith(ended);
    connection.dispose();
  });

  it("passes on the match summary, and does without one it can't read", async () => {
    const { on, events, connection } = await enter();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    on[MATCH_SUMMARY_MESSAGE]!({ nonsense: true });
    expect(events["summary"]).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    const summary = { matchId: "0190a000-0000-7000-8000-000000000000", mode: "ffa", mapId: "arena-01", endReason: "time", durationMs: 180_000, participants: [] };
    on[MATCH_SUMMARY_MESSAGE]!(summary);
    expect(events["summary"]).toHaveBeenCalledWith(summary);
    connection.dispose();
  });
});

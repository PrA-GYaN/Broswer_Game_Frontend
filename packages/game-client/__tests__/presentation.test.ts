/** Controls, settings, shots, the view of the match and the window layout (F1-T03, F3-T02, F4). */
import { LASER_RANGE, createPlayer } from "@pragyan0000/arena-game-core";
import { Action, type ArenaStateSnapshot, type PlayerStateSnapshot } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { parseSettings } from "../src/config.js";
import { ControlState } from "../src/input/Controls.js";
import { estimateRewindTicks, laserLength, shotsBetween } from "../src/netcode/shots.js";
import { ZoneEdge } from "../src/render/ZoneEdge.js";
import { fitArena, toWorld } from "../src/render/viewport.js";
import { viewMatch } from "../src/view.js";

const player = (over: Partial<PlayerStateSnapshot> = {}): PlayerStateSnapshot => {
  const { id: _id, ...rest } = createPlayer("p", 800, 450);
  return { ...rest, name: "Nova", bot: false, lastProcessedSeq: 0, ...over };
};
const state = (over: Partial<ArenaStateSnapshot> = {}): ArenaStateSnapshot => ({
  serverTick: 1000,
  mode: "ffa",
  players: { me: player(), foe: player() },
  phase: "playing",
  phaseEndsAt: 1090,
  matchId: "",
  botsEnabled: true,
  roomCode: "",
  mapId: "arena-01",
  zone: { x: 800, y: 450, radius: 700, nextRadius: 520, shrinksAt: 1031 },
  pickups: {},
  scores: {},
  ...over,
});

describe("settings from the URL", () => {
  it("has no simulated latency and a 120 ms interpolation delay by default", () => {
    expect(parseSettings("")).toEqual({ latency: { rttMs: 0, jitterMs: 0, stallPercent: 0 }, interpDelayMs: 120, interpDelayIsFixed: false, debug: false });
  });
  it("reads every parameter, and ignores or limits nonsense", () => {
    expect(parseSettings("?rtt=150&jitter=30&stall=2&interp=200&debug=1")).toEqual({
      latency: { rttMs: 150, jitterMs: 30, stallPercent: 2 },
      interpDelayMs: 200,
      interpDelayIsFixed: true,
      debug: true,
    });
    expect(parseSettings("?rtt=-5&jitter=abc&stall=900&interp=")).toEqual({ latency: { rttMs: 0, jitterMs: 0, stallPercent: 100 }, interpDelayMs: 120, interpDelayIsFixed: false, debug: false });
  });
});

describe("ControlState", () => {
  it("turns keys into a direction and an action bitmask", () => {
    const controls = new ControlState();
    controls.press("up");
    controls.press("right");
    controls.press("fire");
    controls.press("shield");
    expect(controls.take()).toEqual({ move: { x: 1, y: -1 }, actions: Action.FIRE | Action.SHIELD });
    controls.press("left");
    expect(controls.peek().move.x).toBe(0);
  });
  it("counts a tap between two ticks once", () => {
    const controls = new ControlState();
    controls.press("dash");
    controls.release("dash");
    expect(controls.peek().actions).toBe(Action.DASH);
    expect(controls.take().actions).toBe(Action.DASH);
    expect(controls.take().actions).toBe(0);
  });
  it("lets go of everything when the window loses focus", () => {
    const controls = new ControlState();
    controls.press("up");
    controls.releaseAll();
    expect(controls.take()).toEqual({ move: { x: 0, y: 0 }, actions: 0 });
  });
});

describe("shots", () => {
  it("draws the laser to the first player in its way, or its full range", () => {
    const origin = { x: 0, y: 0 };
    expect(laserLength(origin, 0, [])).toBe(LASER_RANGE);
    expect(laserLength(origin, 0, [{ x: 200, y: 0 }, { x: 100, y: 0 }])).toBe(80);
    expect(laserLength(origin, 0, [{ x: -100, y: 0 }, { x: 100, y: 21 }])).toBe(LASER_RANGE);
  });
  it("recognises other players' shots by their fire interval, but not a cooldown reset", () => {
    const before = state({ players: { me: player(), foe: player({ fireReadyAt: 990 }), third: player({ fireReadyAt: 1005 }) } });
    const after = state({ players: { me: player({ fireReadyAt: 1008 }), foe: player({ fireReadyAt: 1009, aim: 1 }), third: player({ fireReadyAt: 1000 }) } });
    expect(shotsBetween(before, after, "me")).toEqual([{ shooterId: "foe", tick: 999, aim: 1 }]);
    expect(shotsBetween(undefined, after, "me")).toEqual([]);
  });
  it("limits the estimated rewind as the server does", () => {
    expect(estimateRewindTicks(100, 95, 150, 120)).toBe(5);
    expect(estimateRewindTicks(100, 50, 0, 120)).toBe(5); // 120 ms + 2 ticks
    expect(estimateRewindTicks(100, 50, 500, 120)).toBe(9); // 300 ms
    expect(estimateRewindTicks(100, 110, 0, 120)).toBe(0);
  });
});

describe("the view of the match", () => {
  const self = { id: "me", ...player({ hp: 60, dashReadyAt: 1045, shieldUntil: 1010, x: 60 }) };
  it("shows time, zone, HP and cooldowns", () => {
    const view = viewMatch(state(), 1000, "me", self, 1000);
    expect(view).toMatchObject({ secondsLeft: 3, zoneShrinksIn: 2, humans: 2 });
    expect(view.self).toMatchObject({ hp: 60, shielded: true, outsideZone: true, fire: { cooldown: 0 }, dash: { cooldown: 0.5, secondsLeft: 1.5 } });
  });
  it("orders the scores: by score while playing, by placement at the end", () => {
    const row = (score: number, placement: number) => ({ name: "Rex", bot: false, eliminations: 0, score, placement, deaths: 0, damageDealt: 0 });
    const ids = (scores: ArenaStateSnapshot["scores"]) => viewMatch(state({ scores }), 1000, "me", self, 1000).scores.map(({ id }) => id);
    expect(ids({ gone: row(5, 0), me: row(10, 0), foe: row(20, 0) })).toEqual(["foe", "me", "gone"]);
    expect(ids({ gone: row(500, 3), me: row(10, 1), foe: row(20, 2) })).toEqual(["me", "foe", "gone"]);
    const { scores } = viewMatch(state({ scores: { gone: row(5, 0), me: row(1, 0) } }), 1000, "me", self, 1000);
    expect(scores).toMatchObject([{ id: "gone", inPlay: false }, { name: "You", isSelf: true, inPlay: true }]);
  });
  it("shows everyone's name, and a bot's label once (F5-T01)", () => {
    const row = (name: string, bot: boolean) => ({ name, bot, eliminations: 0, score: 0, placement: 0, deaths: 0, damageDealt: 0 });
    const { scores, humans } = viewMatch(state({ players: { me: player(), b1: player({ name: "[BOT] Rex", bot: true }) }, scores: { me: row("Nova", false), b1: row("[BOT] Rex", true) } }), 1000, "me", self, 1000);
    expect(scores).toMatchObject([{ id: "b1", name: "[BOT] Rex", bot: true }, { name: "You", bot: false }]);
    expect(humans).toBe(1);
  });
  it("takes the results from the match summary, with everyone who left (F5-T02)", () => {
    const matchId = "0190a000-0000-7000-8000-000000000000";
    const participant = (id: string, name: string, placement: number) => ({ id, name, bot: name.startsWith("[BOT]"), weapon: "smg" as const, placement, score: 9, eliminations: 1, deaths: 0, damageDealt: 75 });
    const summary = { matchId, mode: "ffa", mapId: "arena-01", endReason: "elimination" as const, durationMs: 1000, participants: [participant("me", "Nova", 1), participant("b1", "[BOT] Rex", 2), participant("gone", "Ada", 3)] };
    const names = (phase: "playing" | "ended", id = matchId) => viewMatch(state({ phase, matchId: id }), 1000, "me", self, 1000, summary).scores.map(({ name, damageDealt }) => [name, damageDealt]);
    expect(names("ended")).toEqual([["You", 75], ["[BOT] Rex", 75], ["Ada", 75]]);
    expect(viewMatch(state({ phase: "ended", matchId }), 1000, "me", self, 1000, summary).scores.map(({ weapon }) => weapon)).toEqual(["smg", "smg", "smg"]);
    expect(names("playing")).toEqual([]);
    expect(names("ended", "")).toEqual([]);
  });
  it("counts nothing down while a room without bots waits for a second player", () => {
    const view = (over: Partial<ArenaStateSnapshot>) => viewMatch(state({ phase: "waiting", botsEnabled: false, roomCode: "ABC234", ...over }), 1000, "me", self, 1000);
    expect(view({ phaseEndsAt: 0 })).toMatchObject({ needsPlayer: true, botsEnabled: false, roomCode: "ABC234" });
    expect(view({ phaseEndsAt: 1300 })).toMatchObject({ needsPlayer: false, secondsLeft: 10 });
  });
});

describe("the edge of the zone", () => {
  it("is there from the first moment, and later closes in without a jump", () => {
    const edge = new ZoneEdge();
    expect(edge.radiusAt(0, 0)).toBe(0);
    expect(edge.radiusAt(1000, 16)).toBe(1000);
    expect(edge.radiusAt(1000, 5_000)).toBe(1000);
    let last = 1000;
    for (let now = 10_000; now <= 10_800; now += 16) {
      const radius = edge.radiusAt(750, now);
      expect(radius).toBeLessThanOrEqual(last);
      expect(last - radius).toBeLessThan(10);
      last = radius;
    }
    expect(last).toBe(750);
    // The end of the match.
    expect(edge.radiusAt(0, 11_000)).toBe(0);
  });
});

describe("fitArena", () => {
  it.each([
    [1280, 720, { scale: 0.8, left: 0, top: 0 }],
    [2560, 1440, { scale: 1.6, left: 0, top: 0 }],
    [1600, 1200, { scale: 1, left: 0, top: 150 }],
    [2000, 900, { scale: 1, left: 200, top: 0 }],
  ])("shows the whole arena at %i × %i", (width, height, expected) => {
    const viewport = fitArena(width, height);
    expect(viewport).toEqual(expected);
    const centre = toWorld(viewport, { x: width / 2, y: height / 2 });
    expect(centre.x).toBeCloseTo(800);
    expect(centre.y).toBeCloseTo(450);
  });
});

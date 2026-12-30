/** Prediction, interpolation, doors and shots of the 3D mode, against a server that follows the backend's Arena3dRoom (F8-T07, F10-T10). */
import {
  ACTION_FIRE,
  ACTION_JUMP,
  ACTION_USE,
  ARENA_3D,
  CITADEL,
  EYE_HEIGHT,
  GUNS_3D,
  PLAYER_SPEED,
  TICK_MS,
  addPlayer3d,
  advancePlayerWithActions3d,
  createState3d,
  createWorld3d,
  recoilAt,
  recoilOffset3d,
  shoot3d,
  stepWithActions3d,
  type GameState3d,
  type GunId,
  type Map3d,
  type PlayerInput3d,
  type PlayerState3d,
  type Seen3d,
  type Vec3,
  type World3d,
} from "@pragyan0000/arena-game-core";
import { Action3d, arena3dStateSchema, input3dMsgSchema, shots3dMsgSchema, type Arena3dStateSnapshot, type Input3dMsg, type MatchPhase, type Shot3dMsg } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { PositionSmoother } from "../src/fps/PositionSmoother.js";
import { Predictor3d } from "../src/fps/Predictor3d.js";
import { ShotTracks3d } from "../src/fps/ShotTracks3d.js";
import { SnapshotBuffer3d } from "../src/fps/SnapshotBuffer3d.js";
import { lengthOf, minus } from "../src/fps/vectors.js";
import { viewMatch3d } from "../src/fps/view3d.js";
import { ServerClock } from "../src/netcode/ServerClock.js";
import { FakeHost } from "./fakeHost.js";

const ME = "me";
const FOE = "other";
const INTERP_DELAY_MS = 120;
/** Nothing but a floor. */
const FIELD: Map3d = { ...ARENA_3D, width: 3000, depth: 3000, solids: [{ kind: "floor", min: { x: 0, y: -40, z: 0 }, max: { x: 3000, y: 0, z: 3000 } }] };
const [arena, citadel, field] = [ARENA_3D, CITADEL, FIELD].map(createWorld3d) as [World3d, World3d, World3d];
const GROUND = 0.03125;
type Place = Vec3 & { yaw?: number };

/** The parts of the room that matter here: 1 credit per tick, 6 banked, at most 2 inputs per tick, then the shots, as the shooter saw it. */
class FakeServer {
  sim: GameState3d;
  phase: MatchPhase = "playing";
  queue: Input3dMsg[] = [];
  credits = 0;
  lastSeq = 0;
  /** What the other player does. */
  foe: (tick: number) => PlayerInput3d | undefined = () => undefined;
  rttMs = 0;
  readonly #history = new Map<number, Seen3d>();

  constructor(
    readonly world: World3d,
    me: Place,
    other: Place,
    weapon: GunId = "smg",
  ) {
    let sim: GameState3d = { ...createState3d(1), tick: 100 };
    for (const [id, place] of Object.entries({ [ME]: me, [FOE]: other })) {
      sim = addPlayer3d(world, sim, id, weapon);
      sim = { ...sim, players: sim.players.map((p) => (p.id === id ? { ...p, ...place } : p)) };
    }
    this.sim = sim;
  }

  tick(): Shot3dMsg[] {
    this.credits = Math.min(6, this.credits + 1);
    const due: Input3dMsg[] = [];
    while (due.length < 2 && this.queue.length > 0 && (this.credits > 0 || this.phase !== "playing")) {
      this.credits--;
      due.push(this.queue.shift()!);
      this.lastSeq = due.at(-1)!.seq;
    }
    if (this.phase !== "playing") due.length = 0;
    const fired: Input3dMsg[] = [];
    const foe = this.foe(this.sim.tick);
    const first = stepWithActions3d(this.world, this.sim, new Map([...(due[0] ? ([[ME, due[0]]] as const) : []), ...(foe ? ([[FOE, foe]] as const) : [])]));
    this.sim = first.state;
    if (due[0] && first.actions.get(ME)!.accepted & ACTION_FIRE) fired.push(due[0]);
    if (due[1]) {
      const second = advancePlayerWithActions3d(this.world, this.sim, ME, due[1]);
      this.sim = second.state;
      if (second.actions.get(ME)!.accepted & ACTION_FIRE) fired.push(due[1]);
    }
    const { tick } = this.sim;
    const shots = fired.map((input): Shot3dMsg => {
      const limit = Math.floor(Math.min(9, ((this.rttMs + INTERP_DELAY_MS) * 30) / 1000 + 2));
      const rewind = Math.min(Math.max(0, tick - input.viewTick), limit);
      const { state, shot } = shoot3d(this.world, this.sim, ME, input, this.#history.get(tick - rewind) ?? this.sim);
      this.sim = state;
      return { ...shot!, tick, ends: shot!.ends.map(({ damage: _damage, ...end }) => end) };
    });
    this.#history.set(tick, { players: this.sim.players, doors: this.sim.doors });
    return shots;
  }

  get me() {
    return this.sim.players.find((p) => p.id === ME)!;
  }
  get other() {
    return this.sim.players.find((p) => p.id === FOE)!;
  }

  snapshot(): Arena3dStateSnapshot {
    const { map } = this.world;
    return arena3dStateSchema.parse({
      serverTick: this.sim.tick,
      mode: "fps",
      players: Object.fromEntries(this.sim.players.map(({ id, airDebt: _airDebt, ...p }) => [id, { ...p, name: id, bot: false, lastProcessedSeq: id === ME ? this.lastSeq : 0 }])),
      phase: this.phase,
      phaseEndsAt: 9999,
      matchId: "",
      mapId: map.id,
      botsEnabled: true,
      roomCode: "",
      zone: { x: 800, z: 600, radius: 1010, nextRadius: 770, shrinksAt: 1000 },
      pickups: {},
      doors: Object.fromEntries(map.doors.map(({ id }, i) => [id, this.sim.doors[i] ?? { open: true, changedAt: 0 }])),
      scores: {},
    });
  }
}

interface Moment {
  /** Of the client, from 0. */
  readonly tick: number;
  /** The server's, for this input. */
  readonly serverTick: number;
  readonly self: PlayerState3d;
  /** The other player as drawn in the last frame. */
  readonly foe: Vec3 | undefined;
}
interface Conditions {
  readonly seconds: number;
  readonly rttMs: number;
  readonly jitterMs?: number;
  /** What to send as viewTick for the tick that was drawn. */
  readonly viewTick?: (drawn: number) => number;
}

/** Runs for some seconds with a delay in both directions, a state every 50 ms, and a frame every 16.7 ms. */
function play(server: FakeServer, control: (moment: Moment) => PlayerInput3d, { seconds, rttMs, jitterMs = 0, viewTick = Math.round }: Conditions) {
  server.rttMs = rttMs;
  const host = new FakeHost();
  const predictor = new Predictor3d(server.world, ME);
  const tracks = new ShotTracks3d(server.world, ME);
  const buffer = new SnapshotBuffer3d();
  const clock = new ServerClock();
  let latest = server.snapshot();
  predictor.reconcile(latest);
  // In order, as on a WebSocket.
  const channel = () => {
    let last = 0;
    return (run: () => void) => {
      last = Math.max(last, host.now() + rttMs / 2 + (host.random() * 2 - 1) * jitterMs);
      host.schedule(run, last - host.now());
    };
  };
  const [up, down] = [channel(), channel()];
  const seen = { corrections: [] as number[], fired: 0, onTarget: 0, hits: 0, damage: 0, unpredicted: 0, highest: 0 };
  let [clientTicks, serverTicks, states] = [0, 0, 0];
  let drawn: { tick: number; players: Readonly<Record<string, Vec3>> } = { tick: 0, players: {} };
  for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
    host.advanceTo(now);
    for (; serverTicks * TICK_MS <= now; serverTicks++) {
      const shots = server.tick();
      if (shots.length === 0) continue;
      down(() => {
        for (const { shot, hits, damage } of tracks.receive(shots3dMsgSchema.parse(shots), predictor.doors, (id) => latest.players[id]!.hp, host.now())) {
          if (shot) seen.unpredicted++;
          if (hits.length > 0) seen.hits++;
          seen.damage += damage;
        }
      });
    }
    for (; states * 50 <= now; states++) {
      const snapshot = server.snapshot();
      down(() => {
        latest = snapshot;
        clock.patch(snapshot.serverTick, host.now());
        buffer.push(snapshot);
        tracks.confirm(snapshot.players[ME]!.lastProcessedSeq);
        seen.corrections.push(lengthOf(predictor.reconcile(snapshot)));
      });
    }
    for (; clientTicks * TICK_MS <= now; clientTicks++) {
      const foe = drawn.players[FOE];
      const held = control({ tick: clientTicks, serverTick: predictor.tick + 1, self: predictor.self!, foe });
      const input = input3dMsgSchema.parse({ seq: clientTicks + 1, ...held, actions: predictor.worthSending(held.actions), viewTick: Math.max(0, viewTick(drawn.tick)) });
      if (predictor.apply(input) & Action3d.FIRE) {
        const shooter = { ...predictor.self!, yaw: input.yaw, pitch: input.pitch };
        const { impacts } = tracks.fire({ seq: input.seq, shooter, tick: predictor.tick }, foe ? [{ id: FOE, x: foe.x, y: foe.y, z: foe.z }] : [], predictor.doors, host.now());
        seen.fired++;
        // It has met no wall, so it ends at the other player.
        if (impacts.length === 0) seen.onTarget++;
      }
      seen.highest = Math.max(seen.highest, predictor.self!.y);
      up(() => server.queue.push(input));
    }
    drawn = buffer.sample(clock.tickAt(host.now()) - INTERP_DELAY_MS / TICK_MS);
    tracks.due(drawn.tick, predictor.doors, host.now());
  }
  return { predictor, tracks, seen };
}

const still: PlayerInput3d = { move: { x: 0, z: 0 }, yaw: 0, pitch: 0, actions: 0 };
const FAR_AWAY = { x: 1520, y: GROUND, z: 80 };

/** Puts the middle of the screen on the other player's chest, as somebody does who sees the view climb. */
function aimAt(self: PlayerState3d, foe: Vec3, tick: number): { yaw: number; pitch: number } {
  const away = { x: foe.x - self.x, y: foe.y + 50 - self.y - EYE_HEIGHT, z: foe.z - self.z };
  const kick = recoilOffset3d(self.weapon, recoilAt(GUNS_3D[self.weapon], self, tick));
  return { yaw: Math.atan2(away.z, away.x) - kick.yaw, pitch: Math.atan2(away.y, Math.hypot(away.x, away.z)) - kick.pitch };
}

describe("Predictor3d", () => {
  it("moves in the tick of the input, and jumps", () => {
    const server = new FakeServer(arena, { x: 80, y: GROUND, z: 80 }, FAR_AWAY);
    const predictor = new Predictor3d(arena, ME);
    predictor.reconcile(server.snapshot());
    predictor.apply({ seq: 1, viewTick: 0, ...still, move: { x: 1, z: 0 }, actions: ACTION_JUMP });
    expect(predictor.self!.x).toBeCloseTo(80 + PLAYER_SPEED);
    expect(predictor.self!.y).toBeGreaterThan(5);
    expect(server.me.x).toBe(80);
  });

  it("needs no correction at all at a steady 150 ms, while running, jumping, on ramps and along walls", () => {
    const server = new FakeServer(arena, { x: 370, y: GROUND, z: 600 }, FAR_AWAY);
    // Up the ramp to the bridge, and then round in circles with a jump now and then.
    const { seen } = play(server, ({ tick }) => ({ ...still, move: tick < 40 ? { x: 1, z: 0 } : { x: Math.cos(tick / 15), z: Math.sin(tick / 15) }, actions: tick % 25 === 0 ? ACTION_JUMP : 0 }), { seconds: 12, rttMs: 150 });
    expect(seen.highest).toBeGreaterThan(119);
    expect(Math.max(...seen.corrections)).toBeLessThan(1e-6);
  });

  it("corrects rarely and by little at ?rtt=150&jitter=30 (F8 AC3)", () => {
    const server = new FakeServer(arena, { x: 370, y: GROUND, z: 600 }, FAR_AWAY);
    const { seen } = play(server, ({ tick }) => ({ ...still, move: { x: Math.cos(tick / 15), z: Math.sin(tick / 15) }, actions: tick % 40 === 0 ? ACTION_JUMP : 0 }), { seconds: 30, rttMs: 150, jitterMs: 30 });
    expect(seen.corrections.filter((size) => size > 1).length / seen.corrections.length).toBeLessThan(0.05);
  });

  it("slows down with the scope exactly as the server does", () => {
    const server = new FakeServer(field, { x: 500, y: GROUND, z: 500 }, { x: 2500, y: GROUND, z: 2500 }, "sniper");
    const { seen, predictor } = play(server, ({ tick }) => ({ ...still, move: { x: 1, z: 0 }, actions: tick % 40 < 20 ? Action3d.SCOPE : 0 }), { seconds: 4, rttMs: 150 });
    expect(Math.max(...seen.corrections)).toBeLessThan(1e-6);
    expect(predictor.self!.x).toBeLessThan(500 + 0.8 * 120 * PLAYER_SPEED);
  });

  it("predicts nothing outside `playing`", () => {
    const server = new FakeServer(arena, { x: 80, y: GROUND, z: 80 }, FAR_AWAY);
    server.phase = "countdown";
    const predictor = new Predictor3d(arena, ME);
    predictor.reconcile(server.snapshot());
    expect(predictor.apply({ seq: 1, viewTick: 0, ...still, move: { x: 1, z: 0 }, actions: ACTION_FIRE })).toBe(0);
    expect(predictor.self!.x).toBe(80);
    expect(predictor.worthSending(ACTION_FIRE | ACTION_JUMP)).toBe(0);
  });
});

describe("doors (F10-T02)", () => {
  const FOUNDRY = CITADEL.doors.findIndex(({ id }) => id === "foundry");
  /** West of the door, on the way through. */
  const BEFORE = { x: 700, y: GROUND, z: 960 };
  const FAR = { x: 2900, y: GROUND, z: 2300 };

  it("a player who uses one is stopped by it, and let through again, with no correction at a steady 150 ms", () => {
    const server = new FakeServer(citadel, BEFORE, FAR);
    const places: number[] = [];
    const { seen, predictor } = play(
      server,
      ({ tick, self }) => {
        places[tick] = self.x;
        return { ...still, move: { x: 1, z: 0 }, actions: tick === 13 || tick === 60 ? ACTION_USE : 0 };
      },
      { seconds: 4, rttMs: 150 },
    );
    // The door's near side is at 880, and a body is 20 wide.
    expect(places[58]).toBeCloseTo(860, 0);
    expect(server.me.x).toBeGreaterThan(1000);
    expect(predictor.doors[FOUNDRY]!.open).toBe(true);
    expect(Math.max(...seen.corrections)).toBeLessThan(1e-6);
  });

  it("one that somebody else closes in front of a runner moves the camera back once, and smoothly (F10 AC6)", () => {
    const server = new FakeServer(citadel, { ...BEFORE, x: 500 }, { x: 960, y: GROUND, z: 925 });
    // The runner is at 800 on the server by then, and already past the door on their own screen.
    server.foe = (tick) => ({ ...still, actions: tick === 100 + 32 ? ACTION_USE : 0 });
    const { seen, predictor } = play(server, () => ({ ...still, move: { x: 1, z: 0 } }), { seconds: 3, rttMs: 300 });
    expect(server.sim.doors[FOUNDRY]!.open).toBe(false);
    expect(predictor.self!.x).toBeCloseTo(860, 0);
    const felt = seen.corrections.filter((size) => size > 1);
    expect(felt).toHaveLength(1);
    const smoother = new PositionSmoother();
    smoother.absorb({ x: felt[0]!, y: 0, z: 0 });
    expect(smoother.offset.x).toBe(felt[0]);
  });

  it("is only offered, and only sent, at a switch", () => {
    const predictor = new Predictor3d(citadel, ME);
    predictor.reconcile(new FakeServer(citadel, { x: 845, y: GROUND, z: 940 }, FAR).snapshot());
    expect(predictor.doorInReach).toBe(FOUNDRY);
    expect(predictor.worthSending(ACTION_USE)).toBe(ACTION_USE);
    predictor.reconcile(new FakeServer(citadel, { x: 500, y: GROUND, z: 940 }, FAR).snapshot());
    expect(predictor.doorInReach).toBeUndefined();
    expect(predictor.worthSending(ACTION_USE)).toBe(0);
  });
});

describe("PositionSmoother", () => {
  it("fades a small correction and shows a large one at once", () => {
    const smoother = new PositionSmoother();
    smoother.absorb({ x: 6, y: 8, z: 0 });
    smoother.fade(100);
    expect(lengthOf(smoother.offset)).toBeCloseTo(0.5, 1);
    smoother.absorb({ x: 0, y: 200, z: 0 });
    expect(lengthOf(smoother.offset)).toBe(0);
  });
});

describe("SnapshotBuffer3d", () => {
  it("draws the others between two states, in height and aim too, and turns them the short way round", () => {
    const at = (tick: number, place: Place) => {
      const server = new FakeServer(arena, { x: 80, y: 0, z: 80 }, place);
      return { ...server.snapshot(), serverTick: tick };
    };
    const buffer = new SnapshotBuffer3d();
    buffer.push(at(10, { x: 100, y: 0, z: 200, yaw: 3 }));
    buffer.push(at(12, { x: 120, y: 10, z: 220, yaw: -3 }));
    const other = buffer.sample(11).players[FOE]!;
    expect(other).toMatchObject({ x: 110, y: 5, z: 210 });
    expect(Math.abs(other.yaw)).toBeCloseTo(Math.PI);
  });
});

describe("shots under delay", () => {
  const [me, foe] = [{ x: 500, y: GROUND, z: 500 }, { x: 900, y: GROUND, z: 500 }];
  /** The other player runs from side to side, 1 s each way. */
  const running = (tick: number): PlayerInput3d => ({ ...still, move: { x: 0, z: Math.floor(tick / 30) % 2 === 0 ? 1 : -1 } });
  /** With time between the shots for the gun to settle: in a burst, the spread alone makes some miss. */
  const duel = (viewTick?: (drawn: number) => number) => {
    const server = new FakeServer(field, me, foe, "pistol");
    // Nobody dies of it here.
    server.sim = { ...server.sim, players: server.sim.players.map((p) => (p.id === FOE ? { ...p, hp: 60_000 } : p)) };
    server.foe = running;
    const { seen } = play(server, ({ self, foe: target, tick, serverTick }) => (target ? { ...still, ...aimAt(self, target, serverTick), actions: tick % 18 === 0 ? ACTION_FIRE : 0 } : still), { seconds: 45, rttMs: 150, jitterMs: 30, ...(viewTick && { viewTick }) });
    return { server, seen };
  };

  it("a shot on a moving player's body as drawn counts as a hit at ?rtt=150&jitter=30 (F10 AC3)", () => {
    const { server, seen } = duel();
    expect(seen.onTarget).toBeGreaterThan(60);
    expect(seen.hits / seen.onTarget).toBeGreaterThan(0.95);
    // The damage shown is what the server took, but for the shots whose answer is still on its way.
    expect(60_000 - server.other.hp - seen.damage).toBeLessThanOrEqual(2 * 26);
    expect(seen.unpredicted).toBeLessThan(5);
  });

  it("without the right viewTick it would not", () => {
    const { seen } = duel((drawn) => Math.round(drawn) + 9);
    expect(seen.hits / seen.onTarget).toBeLessThan(0.5);
  });

  it.each(["pistol", "smg", "shotgun", "sniper"] as const)("the %s hits, and shows no more damage than there was HP", (weapon) => {
    const server = new FakeServer(field, me, { ...foe, x: 700 }, weapon);
    const { seen } = play(server, ({ self, foe: target, tick, serverTick }) => ({ ...still, ...(target && aimAt(self, target, serverTick)), actions: Action3d.SCOPE | (tick > 20 && target ? ACTION_FIRE : 0) }), { seconds: 6, rttMs: 150, jitterMs: 30 });
    expect(server.other.alive).toBe(false);
    expect(seen.damage).toBe(100);
  });
});

describe("ShotTracks3d", () => {
  const me = { x: 100, y: GROUND, z: 200 };
  const setup = (world: World3d, place: Place, weapon: GunId = "pistol") => {
    const server = new FakeServer(world, place, { x: 1500, y: GROUND, z: 1100 }, weapon);
    return { tracks: new ShotTracks3d(world, ME), shooter: { ...server.me, yaw: 0, pitch: 0 } };
  };
  const answer = (more: Partial<Shot3dMsg> = {}): Shot3dMsg => ({
    id: 1,
    tick: 101,
    shooterId: ME,
    weapon: "pistol",
    from: { x: 100, y: 80, z: 200 },
    ends: [{ x: 104, y: 0, z: 200, hit: "solid", targetId: null, part: null, through: null }],
    ...more,
  });

  it("draws the player's own shot at once, with its mark, and moves the mark to where the server says", () => {
    const { tracks, shooter } = setup(field, me);
    const before = tracks.marks;
    const shot = tracks.fire({ seq: 5, shooter: { ...shooter, pitch: -1.5 }, tick: 100 }, [], [], 0);
    // The renderer only looks at a new list.
    expect(tracks.marks).not.toBe(before);
    expect(shot.impacts).toMatchObject([{ on: "solid" }]);
    expect(tracks.marks).toHaveLength(1);
    expect(tracks.marks[0]!.normal).toEqual({ x: 0, y: 1, z: 0 });
    const [verdict] = tracks.receive([answer()], [], () => 100, 150);
    expect(verdict).toEqual({ shot: undefined, hits: [], damage: 0, head: false });
    expect(tracks.marks.map(({ at }) => at)).toEqual([{ x: 104, y: 0, z: 200 }]);
    tracks.confirm(5);
    expect(tracks.marks).toHaveLength(1);
    tracks.due(0, [], 20_000);
    expect(tracks.marks).toHaveLength(0);
  });

  it("takes back a shot that the server refused, and draws one that only the server has fired", () => {
    const { tracks, shooter } = setup(field, me);
    tracks.fire({ seq: 5, shooter: { ...shooter, pitch: -1.5 }, tick: 100 }, [], [], 0);
    tracks.confirm(5);
    expect(tracks.marks).toHaveLength(0);
    expect(tracks.receive([answer()], [], () => 100, 150)[0]!.shot).toMatchObject({ shooterId: ME, impacts: [{ on: "solid" }] });
  });

  it("says nothing about a hit before the server does, and then tells the head from the body", () => {
    const { tracks, shooter } = setup(field, me);
    const shot = tracks.fire({ seq: 1, shooter, tick: 100 }, [{ id: FOE, x: 300, y: 0, z: 200 }], [], 0);
    expect(shot.ends[0]!.x).toBeLessThan(300);
    expect(shot.impacts).toEqual([]);
    const at = { x: 290, y: 80, z: 200 };
    const [verdict] = tracks.receive([answer({ ends: [{ ...at, hit: "player", targetId: FOE, part: "head", through: null }] })], [], () => 100, 150);
    expect(verdict).toMatchObject({ hits: [at], damage: 78, head: true });
  });

  it("draws another player's shot when they are seen to fire, but not long after", () => {
    const { tracks } = setup(field, me);
    tracks.receive([answer({ shooterId: FOE, tick: 100 }), answer({ id: 2, shooterId: FOE, tick: 108 })], [], () => 100, 0);
    expect(tracks.due(99.5, [], 0)).toEqual([]);
    expect(tracks.due(100.2, [], 0)).toHaveLength(1);
    expect(tracks.due(200, [], 0)).toEqual([]);
  });

  it("ends at a closed door, whose marks go when it opens", () => {
    const [door] = CITADEL.doors;
    const { tracks, shooter } = setup(citadel, { x: 700, y: GROUND, z: 970 });
    const shut = [{ open: false, changedAt: 50 }, { open: true, changedAt: 0 }];
    expect(tracks.fire({ seq: 1, shooter, tick: 100 }, [], shut, 0).ends[0]!.x).toBeCloseTo(door!.min.x);
    tracks.fire({ seq: 2, shooter, tick: 100 }, [], [], 0);
    expect(tracks.marks).toHaveLength(2);
    tracks.clearMarksOn(door!);
    expect(tracks.marks).toHaveLength(1);
    expect(lengthOf(minus(tracks.marks[0]!.at, shooter))).toBeGreaterThan(200);
  });
});

describe("viewMatch3d", () => {
  it("shows ammo and the zone, and neither dash nor shield", () => {
    const server = new FakeServer(arena, { x: 80, y: 0, z: 80 }, FAR_AWAY, "shotgun");
    const state = server.snapshot();
    const view = viewMatch3d({ ...state, zone: { ...state.zone, radius: 100 } }, state.serverTick, ME, server.me, state.serverTick);
    expect(view.mapName).toBe("Arena");
    expect(view.self).toMatchObject({ hp: 100, weapon: "shotgun", outsideZone: true, dash: undefined, shield: undefined });
    expect(view.self!.ammo).toEqual({ left: GUNS_3D.shotgun.magazine, magazine: GUNS_3D.shotgun.magazine, reload: undefined });
  });
});

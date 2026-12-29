/** Prediction, interpolation and bullets of the 3D mode, against a server that follows the backend's Arena3dRoom (F8-T07). */
import {
  ACTION_FIRE,
  ACTION_JUMP,
  ARENA_3D,
  EYE_HEIGHT,
  GUNS_3D,
  PLAYER_HEIGHT,
  PLAYER_SPEED,
  TICK_MS,
  addPlayer3d,
  advanceGuns3d,
  advancePlayerWithActions3d,
  createState3d,
  createWorld3d,
  shoot3d,
  stepWithActions3d,
  type Bullet3d,
  type GameState3d,
  type GunId,
  type PlayerInput3d,
} from "@pragyan0000/arena-game-core";
import {
  Action3d,
  arena3dStateSchema,
  bulletEnd3dMsgSchema,
  bulletStart3dMsgSchema,
  input3dMsgSchema,
  type Arena3dStateSnapshot,
  type BulletEnd3d,
  type BulletStart3d,
  type Input3dMsg,
  type MatchPhase,
} from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { BulletTracks3d } from "../src/fps/BulletTracks3d.js";
import { PositionSmoother } from "../src/fps/PositionSmoother.js";
import { Predictor3d } from "../src/fps/Predictor3d.js";
import { SnapshotBuffer3d } from "../src/fps/SnapshotBuffer3d.js";
import { directionOf, lengthOf, minus } from "../src/fps/vectors.js";
import { viewMatch3d } from "../src/fps/view3d.js";
import { FakeHost } from "./fakeHost.js";

const ME = "me";
const world = createWorld3d(ARENA_3D);
type Place = { x: number; y: number; z: number; yaw?: number };

/** The parts of the room that matter here: 1 credit per tick, 6 banked, at most 2 inputs per tick, then bullets and shots. */
class FakeServer {
  sim: GameState3d;
  phase: MatchPhase = "playing";
  queue: Input3dMsg[] = [];
  credits = 0;
  lastSeq = 0;

  constructor(me: Place, other: Place, weapon: GunId = "smg") {
    let sim: GameState3d = { ...createState3d(1), tick: 100 };
    for (const [id, place] of Object.entries({ [ME]: me, other })) {
      sim = addPlayer3d(world, sim, id, weapon);
      sim = { ...sim, players: sim.players.map((p) => (p.id === id ? { ...p, ...place } : p)) };
    }
    this.sim = sim;
  }

  tick(): { starts: BulletStart3d[]; ends: BulletEnd3d[] } {
    this.credits = Math.min(6, this.credits + 1);
    const due: Input3dMsg[] = [];
    while (due.length < 2 && this.queue.length > 0 && (this.credits > 0 || this.phase !== "playing")) {
      this.credits--;
      due.push(this.queue.shift()!);
      this.lastSeq = due.at(-1)!.seq;
    }
    if (this.phase !== "playing") due.length = 0;
    const before = this.sim.players;
    const shots: Input3dMsg[] = [];
    const first = stepWithActions3d(world, this.sim, new Map(due[0] ? [[ME, due[0]]] : []));
    this.sim = first.state;
    if (due[0] && first.actions.get(ME)!.accepted & ACTION_FIRE) shots.push(due[0]);
    if (due[1]) {
      const second = advancePlayerWithActions3d(world, this.sim, ME, due[1]);
      this.sim = second.state;
      if (second.actions.get(ME)!.accepted & ACTION_FIRE) shots.push(due[1]);
    }
    const flown = advanceGuns3d(world, this.sim, before);
    this.sim = flown.state;
    const { tick } = this.sim;
    const ends = [...flown.ended];
    const starts: BulletStart3d[] = [];
    for (const shot of shots) {
      const { state, fired, ended } = shoot3d(world, this.sim, ME, 2, shot);
      this.sim = state;
      ends.push(...ended);
      starts.push(...fired.map(({ travelled: _travelled, ...bullet }: Bullet3d) => ({ ...bullet, tick, headStart: 2 })));
    }
    return { starts, ends: ends.map(({ id, reason, x, y, z, targetId }) => ({ id, tick, reason, x, y, z, targetId })) };
  }

  get me() {
    return this.sim.players.find((p) => p.id === ME)!;
  }

  snapshot(): Arena3dStateSnapshot {
    return arena3dStateSchema.parse({
      serverTick: this.sim.tick,
      mode: "fps",
      players: Object.fromEntries(this.sim.players.map(({ id, airDebt: _airDebt, ...p }) => [id, { ...p, name: id, bot: false, lastProcessedSeq: id === ME ? this.lastSeq : 0 }])),
      phase: this.phase,
      phaseEndsAt: 9999,
      matchId: "",
      mapId: ARENA_3D.id,
      botsEnabled: true,
      roomCode: "",
      zone: { x: 800, z: 600, radius: 1010, nextRadius: 770, shrinksAt: 1000 },
      pickups: {},
      scores: {},
    });
  }
}

/** Runs for some seconds with a delay in both directions, a state every 50 ms, and a frame every 16.7 ms. */
function play(server: FakeServer, control: (tick: number) => PlayerInput3d, { seconds, rttMs, jitterMs = 0 }: { seconds: number; rttMs: number; jitterMs?: number }) {
  const host = new FakeHost();
  const predictor = new Predictor3d(world, ME);
  const bullets = new BulletTracks3d(world, ME);
  const other = server.sim.players.find((p) => p.id !== ME)!;
  predictor.reconcile(server.snapshot());
  // In order, as on a WebSocket.
  const channel = () => {
    let last = 0;
    return (run: () => void) => {
      last = Math.max(last, host.now() + rttMs / 2 + (host.random() * 2 - 1) * jitterMs);
      host.schedule(run, last - host.now());
    };
  };
  const [up, down] = [channel(), channel()];
  const seen = { corrections: [] as number[], hits: 0, walls: 0, fired: 0, mostBullets: 0, highest: 0 };
  let [clientTicks, serverTicks, states] = [0, 0, 0];
  for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
    host.advanceTo(now);
    for (; serverTicks * TICK_MS <= now; serverTicks++) {
      const { starts, ends } = server.tick();
      if (starts.length > 0) down(() => bullets.start(bulletStart3dMsgSchema.parse(starts), host.now()));
      if (ends.length > 0) down(() => bullets.end(bulletEnd3dMsgSchema.parse(ends)));
    }
    for (; states * 50 <= now; states++) {
      const snapshot = server.snapshot();
      down(() => {
        bullets.confirm(snapshot.players[ME]!.lastProcessedSeq);
        seen.corrections.push(lengthOf(predictor.reconcile(snapshot)));
      });
    }
    for (; clientTicks * TICK_MS <= now; clientTicks++) {
      const held = control(clientTicks);
      const input = input3dMsgSchema.parse({ seq: clientTicks + 1, ...held, actions: predictor.worthSending(held.actions) });
      if (predictor.apply(input) & Action3d.FIRE) {
        const self = predictor.self!;
        const eye = { x: self.x, y: self.y + EYE_HEIGHT, z: self.z };
        bullets.fire({ seq: input.seq, weapon: self.weapon, eye, muzzle: eye, look: input }, host.now());
        seen.fired++;
      }
      seen.highest = Math.max(seen.highest, predictor.self!.y);
      up(() => server.queue.push(input));
    }
    const frame = bullets.frame({ nowMs: host.now(), remoteTick: serverTicks - 6 + 100, rttMs }, [other]);
    seen.mostBullets = Math.max(seen.mostBullets, frame.bullets.length);
    seen.hits += frame.impacts.filter(({ reason, own }) => own && reason === "hit").length;
    seen.walls += frame.impacts.filter(({ reason }) => reason === "wall").length;
  }
  return { predictor, seen };
}

const still: PlayerInput3d = { move: { x: 0, z: 0 }, yaw: 0, pitch: 0, actions: 0 };
const FAR_AWAY = { x: 1520, y: 0.03125, z: 80 };

describe("Predictor3d", () => {
  it("moves in the tick of the input, and jumps", () => {
    const server = new FakeServer({ x: 80, y: 0.03125, z: 80 }, FAR_AWAY);
    const predictor = new Predictor3d(world, ME);
    predictor.reconcile(server.snapshot());
    predictor.apply({ seq: 1, ...still, move: { x: 1, z: 0 }, actions: ACTION_JUMP });
    expect(predictor.self!.x).toBeCloseTo(80 + PLAYER_SPEED);
    expect(predictor.self!.y).toBeGreaterThan(5);
    expect(server.me.x).toBe(80);
  });

  it("needs no correction at all at a steady 150 ms, while running, jumping, on ramps and along walls", () => {
    const server = new FakeServer({ x: 370, y: 0.03125, z: 600 }, FAR_AWAY);
    // Up the ramp to the bridge, and then round in circles with a jump now and then.
    const { seen } = play(server, (tick) => ({ ...still, move: tick < 40 ? { x: 1, z: 0 } : { x: Math.cos(tick / 15), z: Math.sin(tick / 15) }, actions: tick % 25 === 0 ? ACTION_JUMP : 0 }), { seconds: 12, rttMs: 150 });
    expect(seen.highest).toBeGreaterThan(119);
    expect(Math.max(...seen.corrections)).toBeLessThan(1e-6);
  });

  it("corrects rarely and by little at ?rtt=150&jitter=30 (F8 AC3)", () => {
    const server = new FakeServer({ x: 370, y: 0.03125, z: 600 }, FAR_AWAY);
    const { seen } = play(server, (tick) => ({ ...still, move: { x: Math.cos(tick / 15), z: Math.sin(tick / 15) }, actions: tick % 40 === 0 ? ACTION_JUMP : 0 }), { seconds: 30, rttMs: 150, jitterMs: 30 });
    expect(seen.corrections.filter((size) => size > 1).length / seen.corrections.length).toBeLessThan(0.05);
  });

  it("predicts nothing outside `playing`", () => {
    const server = new FakeServer({ x: 80, y: 0.03125, z: 80 }, FAR_AWAY);
    server.phase = "countdown";
    const predictor = new Predictor3d(world, ME);
    predictor.reconcile(server.snapshot());
    expect(predictor.apply({ seq: 1, ...still, move: { x: 1, z: 0 }, actions: ACTION_FIRE })).toBe(0);
    expect(predictor.self!.x).toBe(80);
    expect(predictor.worthSending(ACTION_FIRE | ACTION_JUMP)).toBe(0);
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
      const server = new FakeServer({ x: 80, y: 0, z: 80 }, place);
      return { ...server.snapshot(), serverTick: tick };
    };
    const buffer = new SnapshotBuffer3d();
    buffer.push(at(10, { x: 100, y: 0, z: 200, yaw: 3 }));
    buffer.push(at(12, { x: 120, y: 10, z: 220, yaw: -3 }));
    const other = buffer.sample(11).players["other"]!;
    expect(other).toMatchObject({ x: 110, y: 5, z: 210 });
    expect(Math.abs(other.yaw)).toBeCloseTo(Math.PI);
  });
});

describe("BulletTracks3d", () => {
  const aimAt = (from: Place, to: Place) => {
    const away = { x: to.x - from.x, y: to.y + PLAYER_HEIGHT / 2 - from.y - EYE_HEIGHT, z: to.z - from.z };
    return { yaw: Math.atan2(away.z, away.x), pitch: Math.atan2(away.y, Math.hypot(away.x, away.z)) };
  };

  it.each(["pistol", "smg", "shotgun", "sniper"] as const)("shows the hits of a %s once the server says so", (weapon) => {
    const [me, other] = [{ x: 80, y: 0.03125, z: 80 }, { x: 80, y: 0.03125, z: 280 }];
    const server = new FakeServer(me, other, weapon);
    const { seen } = play(server, () => ({ ...still, ...aimAt(me, other), actions: ACTION_FIRE }), { seconds: 3, rttMs: 150, jitterMs: 30 });
    expect(seen.fired).toBeGreaterThan(0);
    expect(seen.hits).toBeGreaterThan(0);
    expect(server.sim.players.find((p) => p.id === "other")!.hp).toBeLessThan(100);
  });

  it("draws an own bullet from the gun at once, falling, and never behind a wall", () => {
    const tracks = new BulletTracks3d(world, ME);
    const eye = { x: 80, y: EYE_HEIGHT, z: 80 };
    const muzzle = { x: 85, y: EYE_HEIGHT - 10, z: 100 };
    const look = { yaw: Math.PI / 2, pitch: 0 };
    tracks.fire({ seq: 1, weapon: "sniper", eye, muzzle, look }, 0);
    const clock = { remoteTick: 0, rttMs: 100 };
    expect(tracks.frame({ ...clock, nowMs: 0 }, []).bullets[0]!.at).toEqual(muzzle);
    const later = tracks.frame({ ...clock, nowMs: 200 }, []).bullets[0]!;
    expect(later.at.y).toBeLessThan(EYE_HEIGHT);
    expect(later.direction.y).toBeLessThan(0);
    // The outer wall is at z = 1200, but another one is in the way before that, or its range ends.
    for (let nowMs = 200; nowMs < 3000; nowMs += 16) for (const { at } of tracks.frame({ ...clock, nowMs }, []).bullets) expect(at.z).toBeLessThan(ARENA_3D.depth);

    // Straight down it ends at the floor within a few frames.
    tracks.confirm(1);
    tracks.fire({ seq: 2, weapon: "pistol", eye, muzzle: eye, look: { yaw: 0, pitch: -1.5 } }, 5000);
    expect(tracks.frame({ ...clock, nowMs: 5000 }, []).bullets).toHaveLength(1);
    expect(tracks.frame({ ...clock, nowMs: 5000 + (TICK_MS * 1.2 * EYE_HEIGHT) / GUNS_3D.pistol.speed + 5 }, []).bullets).toHaveLength(0);
  });

  it("takes back a shot that the server refused", () => {
    const tracks = new BulletTracks3d(world, ME);
    const eye = { x: 80, y: EYE_HEIGHT, z: 80 };
    tracks.fire({ seq: 5, weapon: "pistol", eye, muzzle: eye, look: { yaw: 1.5, pitch: 0 } }, 0);
    tracks.confirm(5);
    expect(tracks.frame({ nowMs: 10, remoteTick: 0, rttMs: 100 }, []).bullets).toEqual([]);
  });

  it("lets another player's bullet leave the gun when they are seen to fire", () => {
    const tracks = new BulletTracks3d(world, ME);
    const { x: vx, y: vy, z: vz } = directionOf({ yaw: 1.5, pitch: 0 });
    const start: BulletStart3d = { id: 1, shooterId: "other", weapon: "pistol", x: 80, y: 80, z: 80, vx: vx * 30, vy: vy * 30, vz: vz * 30, tick: 100, headStart: 3 };
    tracks.start([start], 0);
    expect(tracks.frame({ nowMs: 0, remoteTick: 99, rttMs: 0 }, [])).toEqual({ bullets: [], impacts: [], gunshots: [] });
    const first = tracks.frame({ nowMs: 0, remoteTick: 100, rttMs: 0 }, []);
    expect(first.gunshots).toEqual([{ shooterId: "other", weapon: "pistol" }]);
    expect(lengthOf(minus(first.bullets[0]!.at, start))).toBeLessThan(1);
  });
});

describe("viewMatch3d", () => {
  it("shows ammo and the zone, and neither dash nor shield", () => {
    const server = new FakeServer({ x: 80, y: 0, z: 80 }, FAR_AWAY, "shotgun");
    const state = server.snapshot();
    const view = viewMatch3d({ ...state, zone: { ...state.zone, radius: 100 } }, state.serverTick, ME, server.me, state.serverTick);
    expect(view.self).toMatchObject({ hp: 100, weapon: "shotgun", outsideZone: true, dash: undefined, shield: undefined });
    expect(view.self!.ammo).toEqual({ left: GUNS_3D.shotgun.magazine, magazine: GUNS_3D.shotgun.magazine, reload: undefined });
  });
});

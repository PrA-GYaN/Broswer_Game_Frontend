/** Guns: ammo, reloading and bullets, against a server that runs the backend's own simulation (F7-T02 to F7-T04, F7-T07). */
import {
  ACTION_DASH,
  ACTION_FIRE,
  ACTION_RELOAD,
  ACTION_SHIELD,
  GUNS,
  TICK_MS,
  WEAPON_IDS,
  advanceBullets,
  createPlayer,
  createState,
  fireGun,
  stepWithActions,
  type Bullet,
  type GameState,
  type GunId,
  type PlayerState,
  type WeaponId,
} from "@pragyan0000/arena-game-core";
import {
  WEAPONS,
  arenaStateSchema,
  bulletEndSchema,
  bulletStartSchema,
  inputMsgSchema,
  type ArenaStateSnapshot,
  type BulletEnd,
  type BulletStart,
  type InputMsg,
} from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { ControlState } from "../src/input/Controls.js";
import { DelayLine } from "../src/net/DelayLine.js";
import { BulletTracks } from "../src/netcode/BulletTracks.js";
import { Predictor } from "../src/netcode/Predictor.js";
import { ServerClock } from "../src/netcode/ServerClock.js";
import { shotsBetween } from "../src/netcode/shots.js";
import { viewMatch } from "../src/view.js";
import { FakeHost } from "./fakeHost.js";

const ME = "me";
const FOE = "foe";
const ALL = ACTION_FIRE | ACTION_DASH | ACTION_SHIELD | ACTION_RELOAD;
const GUN_IDS = WEAPON_IDS.filter((weapon): weapon is GunId => weapon !== "laser");
const input = (seq: number, actions = 0, aim = 0): InputMsg => inputMsgSchema.parse({ seq, move: { x: 0, y: 0 }, aim, actions, viewTick: 0 });
const startOf = ({ id, shooterId, weapon, originX, originY, angle, firedAt, headStart }: Bullet): BulletStart =>
  bulletStartSchema.parse({ id, shooterId, weapon, x: originX, y: originY, angle, tick: firedAt, headStart });

/** What ArenaMatchRoom does in a tick, as far as guns go. */
class FakeServer {
  sim: GameState;
  lastSeq = 0;

  constructor(weapon: WeaponId, over: Partial<PlayerState> = {}, foe: Partial<PlayerState> = {}) {
    const players = [{ ...createPlayer(FOE, 1500, 800), ...foe }, { ...createPlayer(ME, 200, 450, weapon), ...over }];
    this.sim = { ...createState(1), tick: 100, players };
  }

  tick(inputs: Readonly<Record<string, InputMsg>> = {}, headStart = 0): { started: BulletStart[]; ended: BulletEnd[] } {
    const before = this.sim.players;
    const { state, actions } = stepWithActions(this.sim, new Map(Object.entries(inputs)));
    this.lastSeq = inputs[ME]?.seq ?? this.lastSeq;
    const moved = advanceBullets(state, before);
    this.sim = moved.state;
    const started: BulletStart[] = [];
    const ended = [...moved.ended];
    for (const [id, { accepted }] of actions) {
      if (!(accepted & ACTION_FIRE)) continue;
      const shot = fireGun(this.sim, id, inputs[id]!.aim, headStart);
      this.sim = shot.state;
      started.push(...shot.fired.map(startOf));
      ended.push(...shot.ended);
    }
    return { started, ended: ended.map((end) => bulletEndSchema.parse(end)) };
  }

  snapshot(): ArenaStateSnapshot {
    return arenaStateSchema.parse({
      serverTick: this.sim.tick,
      mode: "ffa",
      players: Object.fromEntries(this.sim.players.map(({ id, ...p }) => [id, { ...p, name: "Nova", bot: false, lastProcessedSeq: id === ME ? this.lastSeq : 0 }])),
      phase: "playing",
      phaseEndsAt: 99_999,
      matchId: "",
      mapId: "arena-01",
      botsEnabled: true,
      roomCode: "",
      zone: { x: 800, y: 450, radius: 920, nextRadius: 700, shrinksAt: 1000 },
      pickups: {},
      scores: {},
    });
  }
}

function predictorOf(server: FakeServer): Predictor {
  const predictor = new Predictor(ME);
  predictor.reconcile(server.snapshot());
  return predictor;
}
const viewOf = (server: FakeServer, predictor: Predictor) => viewMatch(server.snapshot(), 100, ME, predictor.self, predictor.tick).self!;

describe("a gun, as predicted", () => {
  it("can be any of those the server knows, and the laser is there too", () => {
    expect(WEAPONS).toEqual(WEAPON_IDS);
  });

  it.each(GUN_IDS)("%s: fires until it is empty, reloads by itself and goes on, as on the server (F7 AC5)", (weapon) => {
    const { magazine, fireIntervalTicks, reloadTicks, pellets } = GUNS[weapon];
    const server = new FakeServer(weapon);
    const predictor = predictorOf(server);
    let shots = 0;
    let bullets = 0;
    for (let seq = 1; seq <= (magazine - 1) * fireIntervalTicks + Math.max(reloadTicks, fireIntervalTicks) + 1; seq++) {
      const held = input(seq, predictor.worthSending(ACTION_FIRE));
      if (predictor.apply(held) & ACTION_FIRE) shots++;
      bullets += server.tick({ [ME]: held }).started.length;
      const { weapon: _weapon, ammo, reloadUntil, recoil, fireReadyAt } = server.sim.players.find(({ id }) => id === ME)!;
      expect(predictor.self).toMatchObject({ ammo, reloadUntil, recoil, fireReadyAt });
    }
    expect(shots).toBe(magazine + 1);
    expect(bullets).toBe(shots * pellets);
  });

  it("reloads on R, but not with a full magazine, and can't fire meanwhile (F7-T04)", () => {
    const server = new FakeServer("pistol");
    const predictor = predictorOf(server);
    const { magazine, reloadTicks } = GUNS.pistol;
    expect(predictor.worthSending(ACTION_RELOAD)).toBe(0);
    predictor.apply(input(1, ACTION_FIRE));
    expect(viewOf(server, predictor).ammo).toEqual({ left: magazine - 1, magazine, reload: undefined });
    expect(predictor.apply(input(2, predictor.worthSending(ACTION_RELOAD)))).toBe(ACTION_RELOAD);
    expect(predictor.worthSending(ACTION_FIRE | ACTION_RELOAD)).toBe(0);
    for (let seq = 3; seq < 2 + reloadTicks / 2; seq++) expect(predictor.apply(input(seq, ACTION_FIRE))).toBe(0);
    const { ammo } = viewOf(server, predictor);
    expect(ammo!.left).toBe(0);
    expect(ammo!.reload).toBeCloseTo(0.5, 1);
    for (let i = 0; i <= reloadTicks / 2; i++) predictor.apply(input(100 + i));
    expect(viewOf(server, predictor).ammo).toEqual({ left: magazine, magazine, reload: undefined });
  });

  it("has a dash but no shield (F7 AC6)", () => {
    const server = new FakeServer("smg");
    const predictor = predictorOf(server);
    expect(predictor.worthSending(ALL)).toBe(ACTION_FIRE | ACTION_DASH);
    expect(predictor.apply(input(1, ACTION_DASH | ACTION_SHIELD))).toBe(ACTION_DASH);
    expect(viewOf(server, predictor)).toMatchObject({ weapon: "smg", shielded: false, shield: undefined });
  });

  it("has the server's ammo and reload after a reconnect (F7 AC5)", () => {
    const predictor = predictorOf(new FakeServer("sniper"));
    predictor.apply(input(1, ACTION_FIRE));
    predictor.dropPending();
    const server = new FakeServer("sniper", { ammo: 1, reloadUntil: 130 });
    predictor.reconcile(server.snapshot());
    expect(viewOf(server, predictor).ammo).toEqual({ left: 0, magazine: GUNS.sniper.magazine, reload: 1 - 30 / GUNS.sniper.reloadTicks });
  });

  it("gives back the shot the server refused", () => {
    const server = new FakeServer("pistol", { ammo: 5 });
    const predictor = predictorOf(server);
    predictor.apply(input(1, ACTION_FIRE));
    expect(viewOf(server, predictor).ammo!.left).toBe(4);
    server.tick({ [ME]: input(1) });
    predictor.reconcile(server.snapshot());
    expect(viewOf(server, predictor).ammo!.left).toBe(5);
  });
});

describe("the laser is unchanged", () => {
  it("needs no ammo, keeps its shield and never reloads", () => {
    const server = new FakeServer("laser");
    const predictor = predictorOf(server);
    expect(predictor.worthSending(ALL)).toBe(ACTION_FIRE | ACTION_DASH | ACTION_SHIELD);
    expect(viewOf(server, predictor)).toMatchObject({ weapon: "laser", ammo: undefined, shield: { cooldown: 0 } });
  });
  it("is the only weapon whose shots are recognised by the fire interval", () => {
    for (const weapon of WEAPON_IDS) {
      const before = new FakeServer("laser", {}, createPlayer(FOE, 1500, 800, weapon));
      const after = new FakeServer("laser", {}, { ...createPlayer(FOE, 1500, 800, weapon), fireReadyAt: 111 });
      expect(shotsBetween(before.snapshot(), after.snapshot(), ME)).toHaveLength(weapon === "laser" ? 1 : 0);
    }
  });
  it("leaves R on the keyboard to the guns", () => {
    const controls = new ControlState();
    controls.press("reload");
    expect(controls.take().actions).toBe(ACTION_RELOAD);
  });
});

const at = (nowMs: number, remoteTick = 0) => ({ nowMs, remoteTick, rttMs: 100 });

describe("other players' bullets", () => {
  const shoot = (weapon: GunId, headStart = 0, foe: Partial<PlayerState> = {}) => {
    const server = new FakeServer("laser", {}, { ...createPlayer(FOE, 600, 450, weapon), ...foe });
    const { started, ended } = server.tick({ [FOE]: input(1, ACTION_FIRE) }, headStart);
    return { server, started, ended, tick: server.sim.tick };
  };

  it("leave the gun when the shooter is seen firing, and are then exactly where the server has them", () => {
    const { server, started, tick } = shoot("pistol", 3);
    const tracks = new BulletTracks(ME);
    tracks.start(started, 0);
    expect(tracks.frame(at(0, tick - 0.1), []).bullets).toEqual([]);
    const first = tracks.frame(at(0, tick), []);
    expect(first.gunshots).toEqual([{ shooterId: FOE, weapon: "pistol" }]);
    expect(first.bullets).toMatchObject([{ flown: 0, x: 600, y: 450 }]);
    for (let i = 1; i <= 8; i++) {
      server.tick();
      const frame = tracks.frame(at(i * 100, tick + i), []);
      expect(frame.gunshots).toEqual([]);
      const { originX, dirX, travelled } = server.sim.guns.bullets[0]!;
      expect(Math.abs(frame.bullets[0]!.x - (originX + dirX * travelled))).toBeLessThan((3 * GUNS.pistol.speed) / 2 ** (i * 4));
    }
  });

  it("end where and when the server says", () => {
    const { server, started, tick } = shoot("sniper", 0, { x: 100, y: 450 }); // aims at the player, at (200, 450)
    const tracks = new BulletTracks(ME);
    tracks.start(started, 0);
    const { ended } = [server.tick(), server.tick()].find(({ ended }) => ended.length > 0)!;
    expect(ended).toMatchObject([{ reason: "hit", targetId: ME }]);
    tracks.end(ended);
    expect(tracks.frame(at(0, tick), []).impacts).toEqual([]);
    const { bullets, impacts } = tracks.frame(at(16, ended[0]!.tick), []);
    expect(bullets).toEqual([]);
    expect(impacts).toEqual([{ x: ended[0]!.x, y: ended[0]!.y, weapon: "sniper", reason: "hit", concernsSelf: true }]);
    expect(tracks.frame(at(33, ended[0]!.tick + 1), [])).toEqual({ bullets: [], impacts: [], gunshots: [] });
  });

  it("run out of speed without an impact", () => {
    const { server, started, tick } = shoot("shotgun");
    expect(started).toHaveLength(GUNS.shotgun.pellets);
    const tracks = new BulletTracks(ME);
    tracks.start(started, 0);
    expect(tracks.frame(at(0, tick), []).gunshots).toHaveLength(1); // one sound for all of them
    for (let i = 1; i <= 15; i++) {
      tracks.end(server.tick().ended);
      const { bullets, impacts } = tracks.frame(at(i * 33, tick + i), []);
      expect(impacts).toEqual([]);
      expect(bullets).toHaveLength(server.sim.guns.bullets.length);
    }
    expect(server.sim.guns.bullets).toEqual([]);
  });

  it("are drawn again after a reconnection, in the middle of their flight", () => {
    const { server, started, tick } = shoot("sniper");
    const tracks = new BulletTracks(ME);
    tracks.start(started, 0);
    tracks.frame(at(0, tick), []);
    tracks.clear();
    expect(tracks.frame(at(10, tick + 1), []).bullets).toEqual([]);
    for (let i = 0; i < 4; i++) server.tick();
    tracks.start(server.sim.guns.bullets.map(startOf), 100);
    expect(tracks.frame(at(100, tick + 4), []).bullets).toHaveLength(1);
  });
});

describe("the player's own bullets", () => {
  const shot = { seq: 5, x: 200, y: 450, aim: 0 } as const;
  /** The server's answer to that shot. */
  const answer = (weapon: GunId, headStart = 0) => new FakeServer(weapon).tick({ [ME]: input(5, ACTION_FIRE) }, headStart);

  it.each(GUN_IDS)("%s: is on screen in the frame of the shot, and the server's takes over (F7 AC3)", (weapon) => {
    const tracks = new BulletTracks(ME);
    tracks.fire({ ...shot, weapon }, 1000);
    expect(tracks.frame(at(1000), []).bullets).toHaveLength(GUNS[weapon].pellets);
    tracks.start(answer(weapon).started, 1100);
    tracks.confirm(5);
    expect(tracks.frame(at(1100), []).bullets).toHaveLength(GUNS[weapon].pellets);
    expect(tracks.frame(at(1110), []).gunshots).toEqual([]); // it was heard already
  });

  it("disappears without an impact when the server refuses the shot (F7 AC3)", () => {
    const tracks = new BulletTracks(ME);
    tracks.fire({ ...shot, weapon: "sniper" }, 0);
    tracks.confirm(4);
    expect(tracks.frame(at(100), []).bullets).toHaveLength(1);
    tracks.confirm(5);
    expect(tracks.frame(at(116), [])).toEqual({ bullets: [], impacts: [], gunshots: [] });
  });

  it("isn't mistaken for somebody else's", () => {
    const tracks = new BulletTracks(ME);
    tracks.fire({ ...shot, weapon: "pistol" }, 0);
    const server = new FakeServer("laser", {}, createPlayer(FOE, 600, 200, "pistol"));
    tracks.start(server.tick({ [FOE]: input(1, ACTION_FIRE) }).started, 50);
    tracks.start(answer("pistol").started.map((start) => ({ ...start, id: 77 })), 100);
    tracks.confirm(5);
    expect(tracks.frame(at(100, 0), []).bullets).toHaveLength(1);
  });

  it("moves over to the server's path without a jump", () => {
    const tracks = new BulletTracks(ME);
    tracks.fire({ ...shot, weapon: "smg", y: 440 }, 0);
    const [before] = tracks.frame(at(100), []).bullets;
    const { started } = answer("smg", 3);
    tracks.start(started, 100);
    const [after] = tracks.frame(at(100), []).bullets;
    expect(after!.x).toBeCloseTo(before!.x);
    expect(after!.y).toBeCloseTo(before!.y);
    tracks.frame(at(200), []);
    const [later] = tracks.frame(at(260), []).bullets;
    expect(Math.atan2(later!.y - 450, later!.x - 200)).toBeCloseTo(started[0]!.angle, 2);
  });

  it("waits at somebody it touches on screen, without claiming a hit, and flies on if it missed", () => {
    const tracks = new BulletTracks(ME);
    const target = [{ x: 280, y: 450 }];
    tracks.fire({ ...shot, weapon: "sniper" }, 0);
    tracks.start(answer("sniper").started, 10);
    expect(tracks.frame(at(TICK_MS), target)).toEqual({ bullets: [], impacts: [], gunshots: [] });
    expect(tracks.frame(at(TICK_MS + 150), target).bullets).toEqual([]);
    expect(tracks.frame(at(TICK_MS + 210), target)).toMatchObject({ bullets: [{}], impacts: [] });
  });

  it("shows a hit once the server has sent it, even if the bullet has flown its range by then", () => {
    const tracks = new BulletTracks(ME);
    const server = new FakeServer("shotgun", {}, { x: 300, y: 450 });
    tracks.fire({ ...shot, weapon: "shotgun" }, 0);
    const { started } = server.tick({ [ME]: input(5, ACTION_FIRE) });
    const ended = Array.from({ length: 10 }, () => server.tick().ended).flat();
    const hits = ended.filter(({ reason }) => reason === "hit").length;
    expect(hits).toBeGreaterThan(0);
    expect(tracks.frame(at(900), []).bullets).toEqual([]);
    tracks.start(started, 1000);
    tracks.confirm(5);
    expect(tracks.frame(at(1000), [])).toMatchObject({ bullets: [], impacts: [] });
    tracks.end(ended);
    expect(tracks.frame(at(1016), []).impacts.filter(({ reason, concernsSelf }) => reason === "hit" && concernsSelf)).toHaveLength(hits);
  });
});

describe("on a poor connection (?rtt=150&jitter=30&stall=2, F7 AC4)", () => {
  it.each(GUN_IDS)("%s: every bullet flies evenly, whoever fired it", (weapon) => {
    const host = new FakeHost();
    const poor = { rttMs: 150, jitterMs: 30, stallPercent: 2 };
    const server = new FakeServer(weapon, { y: 300 }, createPlayer(FOE, 200, 600, weapon));
    const predictor = predictorOf(server);
    const tracks = new BulletTracks(ME);
    const clock = new ServerClock();
    const down = new DelayLine<() => void>(poor, (receive) => receive(), host);
    const queue: InputMsg[] = [];
    const up = new DelayLine<InputMsg>(poor, (message) => queue.push(message), host);

    let own = 0;
    let steps = 0;
    let even = 0;
    let last: Array<{ x: number; y: number }> = [];
    const frameMs = 1000 / 60;
    const { speed, drag, range, spread, maxRecoil } = GUNS[weapon];
    const slowest = speed - range * drag;
    // 40 seconds. A client and a server tick every second frame.
    for (let frame = 0; frame < 2400; frame++) {
      const now = frame * frameMs;
      host.advanceTo(now);
      if (frame % 2 === 0) {
        const seq = frame / 2 + 1;
        const held = input(seq, predictor.worthSending(ACTION_FIRE));
        if (predictor.apply(held) & ACTION_FIRE) {
          own++;
          tracks.fire({ seq, weapon, x: 200, y: 300, aim: 0 }, now);
        }
        up.push(held);
        const next = queue.shift();
        const { started, ended } = server.tick({ ...(next && { [ME]: next }), [FOE]: input(seq, ACTION_FIRE) }, 3);
        const state = server.snapshot();
        down.push(() => {
          if (started.length > 0) tracks.start(started, host.now());
          if (ended.length > 0) tracks.end(ended);
          clock.patch(state.serverTick, host.now());
          tracks.confirm(state.players[ME]!.lastProcessedSeq);
          predictor.reconcile(state);
        });
      }
      const { bullets } = tracks.frame({ nowMs: now, remoteTick: clock.tickAt(now) - 120 / TICK_MS, rttMs: 150 }, []);
      // Each bullet has moved on from one of the last frame by about half a tick of flight.
      for (const { x, y, flown } of bullets) {
        if (flown < 4 * speed) continue; // leaving the gun, and catching up with the head start
        steps++;
        if (last.some((before) => x - before.x > slowest * 0.3 * Math.cos(spread + maxRecoil) && x - before.x < speed * 0.8 && Math.abs(y - before.y) < speed * 0.3)) even++;
      }
      last = bullets.map(({ x, y }) => ({ x, y }));
    }
    expect(own).toBeGreaterThan(5);
    expect(steps).toBeGreaterThan(100);
    expect(even / steps).toBeGreaterThan(0.97);
  });

});

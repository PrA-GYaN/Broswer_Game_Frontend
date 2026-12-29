/** Prediction and reconciliation against a server that follows the backend's rules (F2-T01 to F2-T03). */
import {
  ACTION_DASH,
  ACTION_FIRE,
  ACTION_SHIELD,
  PLAYER_SPEED,
  advancePlayer,
  createPlayer,
  createState,
  step,
  type GameState,
} from "@pragyan0000/arena-game-core";
import { arenaStateSchema, inputMsgSchema, type ArenaStateSnapshot, type InputMsg, type MatchPhase } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { CorrectionSmoother, SNAP_DISTANCE } from "../src/netcode/CorrectionSmoother.js";
import { Predictor } from "../src/netcode/Predictor.js";

const ME = "me";

/** The parts of ArenaMatchRoom that matter here: a queue, 1 credit per tick, 6 banked, at most 2 inputs per tick. */
class FakeServer {
  sim: GameState = { ...createState(1), tick: 100, players: [createPlayer(ME, 800, 450), createPlayer("other", 1100, 450)] };
  phase: MatchPhase = "playing";
  queue: InputMsg[] = [];
  credits = 0;
  lastSeq = 0;

  tick(): void {
    this.credits = Math.min(6, this.credits + 1);
    const due: InputMsg[] = [];
    while (due.length < 2 && this.queue.length > 0 && (this.credits > 0 || this.phase !== "playing")) {
      this.credits--;
      due.push(this.queue.shift()!);
      this.lastSeq = due.at(-1)!.seq;
    }
    if (this.phase !== "playing") due.length = 0;
    this.sim = step(this.sim, new Map(due[0] ? [[ME, due[0]]] : []));
    if (due[1]) this.sim = advancePlayer(this.sim, ME, due[1]);
  }

  get me() {
    return this.sim.players.find((p) => p.id === ME)!;
  }

  snapshot(): ArenaStateSnapshot {
    return arenaStateSchema.parse({
      serverTick: this.sim.tick,
      mode: "ffa",
      players: Object.fromEntries(this.sim.players.map(({ id, ...p }) => [id, { ...p, name: id, bot: false, lastProcessedSeq: id === ME ? this.lastSeq : 0 }])),
      phase: this.phase,
      phaseEndsAt: 9999,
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

const input = (seq: number, move: InputMsg["move"] = { x: 1, y: 0 }, actions = 0): InputMsg =>
  inputMsgSchema.parse({ seq, move, aim: 0, actions, viewTick: 0 });

/** Plays `ticks` with a one-way delay in ticks, and returns every correction. */
function play(server: FakeServer, predictor: Predictor, ticks: number, delay: number, make: (seq: number) => InputMsg) {
  const up: Array<{ at: number; input: InputMsg }> = [];
  const down: Array<{ at: number; state: ArenaStateSnapshot }> = [];
  const corrections: number[] = [];
  for (let t = 1; t <= ticks; t++) {
    while (up[0] && up[0].at <= t) server.queue.push(up.shift()!.input);
    server.tick();
    if (t % 3 !== 0) down.push({ at: t + delay, state: server.snapshot() }); // 20 of 30 ticks
    while (down[0] && down[0].at <= t) corrections.push(predictor.reconcile(down.shift()!.state).size);
    const next = make(t);
    predictor.apply(next);
    up.push({ at: t + delay, input: next });
  }
  return corrections;
}

describe("Predictor", () => {
  it("moves the player at once, before the server has seen the input", () => {
    const predictor = new Predictor(ME);
    predictor.reconcile(new FakeServer().snapshot());
    predictor.apply(input(1));
    expect(predictor.self!.x).toBe(800 + PLAYER_SPEED);
    expect(predictor.pendingCount).toBe(1);
  });

  it("previews the next tick without changing anything", () => {
    const predictor = new Predictor(ME);
    predictor.reconcile(new FakeServer().snapshot());
    expect(predictor.preview(input(1))!.x).toBe(800 + PLAYER_SPEED);
    expect(predictor.self!.x).toBe(800);
  });

  it("drops confirmed inputs and re-applies the others", () => {
    const server = new FakeServer();
    const predictor = new Predictor(ME);
    predictor.reconcile(server.snapshot());
    for (let seq = 1; seq <= 5; seq++) predictor.apply(input(seq));
    server.queue.push(input(1), input(2));
    server.tick();
    server.tick();
    expect(server.lastSeq).toBe(2);
    const { size } = predictor.reconcile(server.snapshot());
    expect(size).toBe(0);
    expect(predictor.pendingCount).toBe(3);
    expect(predictor.self!.x).toBe(800 + 5 * PLAYER_SPEED);
  });

  it("agrees with the server on a steady connection: walking, turning, dashing and shielding", () => {
    const server = new FakeServer();
    const predictor = new Predictor(ME);
    predictor.reconcile(server.snapshot());
    const corrections = play(server, predictor, 300, 3, (seq) => {
      const x = Math.floor(seq / 25) % 2 ? -1 : 1;
      const y = Math.floor(seq / 40) % 2 ? -1 : 1;
      return input(seq, { x, y }, seq % 100 === 20 ? ACTION_DASH : seq % 160 === 0 ? ACTION_SHIELD : 0);
    });
    expect(Math.max(...corrections.slice(10))).toBeLessThan(1e-9);
    expect(server.me.dashReadyAt).toBeGreaterThan(0);
  });

  it("comes back to the server's position when they disagree (F2 AC2)", () => {
    const server = new FakeServer();
    const predictor = new Predictor(ME);
    predictor.reconcile(server.snapshot());
    predictor.apply(input(1));
    // The server put us somewhere else.
    server.sim = { ...server.sim, players: server.sim.players.map((p) => (p.id === ME ? { ...p, x: 700 } : p)) };
    server.queue.push(input(1));
    server.tick();
    const correction = predictor.reconcile(server.snapshot());
    expect(correction).toEqual({ dx: 100, dy: 0, size: 100 });
    expect(predictor.self!.x).toBe(server.me.x);
    expect(predictor.pendingCount).toBe(0);
  });

  it.each<MatchPhase>(["waiting", "countdown", "ended"])("predicts nothing while %s, but still lets the server confirm", (phase) => {
    const server = new FakeServer();
    server.phase = phase;
    const predictor = new Predictor(ME);
    predictor.reconcile(server.snapshot());
    expect(predictor.worthSending(ACTION_FIRE | ACTION_DASH)).toBe(0);
    expect(predictor.apply(input(1, { x: 1, y: 0 }, ACTION_FIRE))).toBe(0);
    expect(predictor.self!.x).toBe(800);
    server.queue.push(input(1));
    server.tick();
    predictor.reconcile(server.snapshot());
    expect(predictor.pendingCount).toBe(0);
  });

  it("reports a shot only when the fire rate allows it, and never predicts damage", () => {
    const predictor = new Predictor(ME);
    predictor.reconcile(new FakeServer().snapshot());
    const accepted = Array.from({ length: 21 }, (_, i) => predictor.apply(input(i + 1, { x: 0, y: 0 }, ACTION_FIRE)));
    expect(accepted.map((a, i) => (a ? i : -1)).filter((i) => i >= 0)).toEqual([0, 10, 20]);
    expect(predictor.self!.hp).toBe(100);
  });

  it("holds back actions that are far from ready, but not those about to be", () => {
    const predictor = new Predictor(ME);
    predictor.reconcile(new FakeServer().snapshot());
    predictor.apply(input(1, { x: 0, y: 0 }, ACTION_FIRE));
    expect(predictor.worthSending(ACTION_FIRE | ACTION_SHIELD)).toBe(ACTION_SHIELD);
    for (let seq = 2; seq <= 7; seq++) predictor.apply(input(seq, { x: 0, y: 0 }));
    expect(predictor.worthSending(ACTION_FIRE)).toBe(ACTION_FIRE);
  });

  it("is stopped by the other players", () => {
    const server = new FakeServer();
    server.sim = { ...server.sim, players: [createPlayer(ME, 800, 450), createPlayer("other", 850, 450)] };
    const predictor = new Predictor(ME);
    predictor.reconcile(server.snapshot());
    for (let seq = 1; seq <= 3; seq++) predictor.apply(input(seq));
    expect(predictor.self!.x).toBeLessThan(830);
  });
});

describe("CorrectionSmoother", () => {
  it("hides a small correction and lets it fade in about 100 ms", () => {
    const smoother = new CorrectionSmoother();
    smoother.absorb(10, 0);
    expect(smoother.x).toBe(10);
    for (let i = 0; i < 6; i++) smoother.fade(100 / 6);
    expect(smoother.x).toBeGreaterThan(0);
    expect(smoother.x).toBeLessThan(0.6);
  });

  it("shows a correction of more than a player's width at once", () => {
    const smoother = new CorrectionSmoother();
    smoother.absorb(SNAP_DISTANCE, 0);
    expect(smoother.x).toBe(SNAP_DISTANCE);
    smoother.reset();
    smoother.absorb(SNAP_DISTANCE + 1, 0);
    expect(smoother.x).toBe(0);
  });
});

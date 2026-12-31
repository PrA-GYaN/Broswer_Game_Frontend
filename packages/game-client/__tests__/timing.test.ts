/** Fixed input rate, server clock and interpolation (F1-T04, F2-T05, F3-T01 to F3-T03). */
import { TICK_MS, createPlayer } from "@pragyan0000/arena-game-core";
import type { PlayerStateSnapshot } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { FixedTicker, MAX_CATCH_UP_TICKS } from "../src/netcode/FixedTicker.js";
import { Glide } from "../src/netcode/Glide.js";
import { InterpDelay } from "../src/netcode/InterpDelay.js";
import { Playback } from "../src/netcode/Playback.js";
import { ServerClock } from "../src/netcode/ServerClock.js";
import { MAX_EXTRAPOLATION_TICKS, SnapshotBuffer, lerpAngle } from "../src/netcode/SnapshotBuffer.js";

describe("FixedTicker", () => {
  it.each([20, 30, 60, 144, 240])("runs 30 ticks per second at %i frames per second", (fps) => {
    const ticker = new FixedTicker();
    const perSecond: number[] = [];
    ticker.advance(0);
    for (let second = 0; second < 10; second++) {
      let ticks = 0;
      for (let frame = 1; frame <= fps; frame++) ticks += ticker.advance((second + frame / fps) * 1000);
      perSecond.push(ticks);
    }
    for (const ticks of perSecond) expect(Math.abs(ticks - 30)).toBeLessThanOrEqual(1);
    expect(perSecond.reduce((a, b) => a + b)).toBeGreaterThanOrEqual(299);
  });

  it("doesn't send a burst after a long pause, such as a hidden tab", () => {
    const ticker = new FixedTicker();
    ticker.advance(0);
    expect(ticker.advance(60_000)).toBe(MAX_CATCH_UP_TICKS);
    expect(ticker.advance(60_001)).toBe(0);
  });

  it("knows how far the next tick is", () => {
    const ticker = new FixedTicker();
    ticker.advance(0);
    ticker.advance(TICK_MS * 1.25);
    expect(ticker.alpha).toBeCloseTo(0.25);
  });
});

describe("ServerClock", () => {
  it("adds the time since the last patch to its tick", () => {
    const clock = new ServerClock();
    clock.patch(300, 5000);
    expect(clock.latestTickAt(5000 + 2 * TICK_MS)).toBeCloseTo(302);
    expect(clock.tickAt(5000 + 2 * TICK_MS)).toBeCloseTo(302);
  });

  it("runs evenly when patches arrive unevenly", () => {
    const clock = new ServerClock();
    let last = 0;
    for (let i = 0; i < 200; i++) {
      const late = i % 2 ? 30 : 0;
      clock.patch(i * 1.5, i * 50 + late);
      const tick = clock.tickAt(i * 50 + 40);
      if (i > 20) expect(Math.abs(tick - last - 1.5)).toBeLessThan(0.12);
      last = tick;
    }
    expect(clock.serverTickMs).toBeCloseTo(TICK_MS, 0);
  });
});

describe("Glide", () => {
  const RUN = 0.3; // units a ms
  /** Stands for 0.2 s, runs for 0.5 s, runs back for 0.5 s, and stands again. Returns how far behind the drawn place is, and its speed as a part of the running speed. */
  function run(fps: number) {
    const glide = new Glide();
    const at = (ms: number) => RUN * (Math.min(500, Math.max(0, ms - 200)) - Math.min(500, Math.max(0, ms - 700)));
    const frames: Array<{ readonly ms: number; readonly behind: number; readonly speed: number }> = [];
    let last = glide.follow(at(0), 0);
    for (let i = 1; i <= 1.6 * fps; i++) {
      const ms = (i * 1000) / fps;
      const drawn = glide.follow(at(ms), 1000 / fps);
      frames.push({ ms, behind: at(ms) - drawn, speed: ((drawn - last) * fps) / 1000 / RUN });
      last = drawn;
    }
    return frames;
  }

  it.each([30, 60, 144])("draws a runner exactly where they are, except for a moment after a change, at %i frames a second", (fps) => {
    for (const { ms, behind } of run(fps)) {
      const since = Math.min(...[200, 700, 1200].map((change) => (ms >= change ? ms - change : Infinity)));
      if (since === Infinity) expect(behind).toBe(0);
      else if (since > 350) expect(Math.abs(behind)).toBeLessThan(0.1);
      expect(Math.abs(behind)).toBeLessThan(10.5);
      // The first start.
      if (ms < 700) expect(Math.abs(behind)).toBeLessThan(5.3);
    }
  });

  it("starts, turns back and stops without a jerk, and soon enough", () => {
    const frames = run(60);
    // In the game all of it changes at once: by 1 for a start, and by 2 for a turn back.
    for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.speed - frames[i - 1]!.speed)).toBeLessThan(frames[i]!.ms < 700 ? 0.45 : 0.9);
    // Three frames after the key they are at full speed.
    expect(frames.find(({ ms }) => ms >= 200 + 50)!.speed).toBeGreaterThan(0.8);
    for (const { speed } of frames) expect(Math.abs(speed)).toBeLessThan(1.3);
  });

  it("shows somebody who has been put elsewhere there at once", () => {
    const glide = new Glide();
    glide.follow(0, 16);
    glide.follow(5, 16);
    expect(glide.follow(700, 16)).toBe(700);
    expect(glide.follow(700, 16)).toBe(700);
  });
});

describe("InterpDelay", () => {
  /** States every 50 ms, and a frame with each. `needed` says how long a delay each of them needs. */
  function run(delay: InterpDelay, seconds: number, needed: (i: number) => number, from = 0) {
    for (let i = 0; i < seconds * 20; i++) {
      delay.stateArrived(needed(i), from + i * 50);
      delay.advance(50);
    }
  }

  it("stays at the least on an even connection, and through a rare stall", () => {
    const delay = new InterpDelay(120, 200);
    run(delay, 20, (i) => (i % 150 === 149 ? 400 : 70));
    expect(delay.ms).toBe(120);
  });

  it("grows as far as an uneven server needs, slowly, and shrinks again afterwards", () => {
    const delay = new InterpDelay(120, 200);
    run(delay, 0.5, () => 160);
    expect(delay.ms).toBeLessThanOrEqual(120 + 0.1 * 500);
    run(delay, 5, (i) => (i % 10 === 0 ? 160 : 60), 500);
    expect(delay.ms).toBeCloseTo(170);
    run(delay, 20, () => 60, 5500);
    expect(delay.ms).toBeCloseTo(120);
  });

  it("never exceeds the most", () => {
    const delay = new InterpDelay(120, 200);
    run(delay, 5, () => 900);
    expect(delay.ms).toBe(200);
  });
});

describe("Playback", () => {
  const FRAME_MS = 1000 / 60;
  const DELAY_TICKS = 120 / TICK_MS;

  /** Three seconds at 60 frames a second, with a state every 50 ms except in the stall, whose states all arrive at its end. */
  function run(stall: { readonly from: number; readonly to: number }) {
    const playback = new Playback();
    const frames: Array<{ readonly now: number; readonly speed: number; readonly behindMs: number }> = [];
    let last: number | undefined;
    for (let now = 0; now <= 3000; now += FRAME_MS) {
      const arrived = now > stall.from && now < stall.to ? stall.from : now;
      const newest = 100 + (Math.floor(arrived / 50) * 50) / TICK_MS;
      const wanted = 100 + now / TICK_MS - DELAY_TICKS;
      playback.advance(wanted, newest, FRAME_MS);
      expect(playback.tick).toBeLessThanOrEqual(newest + MAX_EXTRAPOLATION_TICKS);
      if (last !== undefined) frames.push({ now, speed: ((playback.tick - last) * TICK_MS) / FRAME_MS, behindMs: (wanted - playback.tick) * TICK_MS });
      last = playback.tick;
    }
    return frames;
  }

  it("keeps step with the server's clock while the states come in time", () => {
    for (const { speed, behindMs } of run({ from: Infinity, to: Infinity })) {
      expect(speed).toBeCloseTo(1, 6);
      expect(behindMs).toBeCloseTo(0, 6);
    }
  });

  it("slows down to a stop when no states come, and then hurries after them without a jump", () => {
    const frames = run({ from: 1000, to: 1450 });
    const speeds = frames.map(({ speed }) => speed);
    expect(Math.min(...speeds)).toBeLessThan(0.05);
    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...speeds)).toBeGreaterThan(1.5);
    expect(Math.max(...speeds)).toBeLessThanOrEqual(2.5);
    // From one frame to the next the speed never changes by much more than a third of the usual one.
    for (let i = 1; i < speeds.length; i++) expect(Math.abs(speeds[i]! - speeds[i - 1]!)).toBeLessThan(0.4);
    // A good second later it is where it should be.
    for (const { now, behindMs } of frames) if (now > 2600) expect(Math.abs(behindMs)).toBeLessThan(2);
  });

  it("jumps when it is more than a second off, as in a tab that was hidden", () => {
    const playback = new Playback();
    playback.advance(100, 104, FRAME_MS);
    expect(playback.tick).toBe(100);
    playback.advance(400, 404, FRAME_MS);
    expect(playback.tick).toBe(400);
    playback.reset();
    playback.advance(20, 24, FRAME_MS);
    expect(playback.tick).toBe(20);
  });
});

const player = (x: number, over: Partial<PlayerStateSnapshot> = {}): PlayerStateSnapshot => {
  const { id: _id, ...rest } = createPlayer("p", x, 100);
  return { ...rest, name: "Nova", bot: false, lastProcessedSeq: 0, vx: 10, ...over };
};

describe("SnapshotBuffer", () => {
  function filled() {
    const buffer = new SnapshotBuffer();
    buffer.push({ serverTick: 10, players: { p: player(100) } });
    buffer.push({ serverTick: 12, players: { p: player(120, { hp: 75 }) } });
    return buffer;
  }

  it("draws between the two snapshots around a tick", () => {
    const { tick, players } = filled().sample(11);
    expect(tick).toBe(11);
    expect(players.p).toMatchObject({ x: 110, hp: 100 });
  });

  it("goes on for one tick at most when it runs out, then holds, and counts the gap once", () => {
    const buffer = filled();
    expect(buffer.sample(12.5)).toMatchObject({ tick: 12.5, players: { p: { x: 125 } } });
    expect(buffer.sample(13)).toMatchObject({ tick: 13, players: { p: { x: 130 } } });
    expect(buffer.sample(20)).toMatchObject({ tick: 13, players: { p: { x: 130 } } });
    expect(buffer.underruns).toBe(1);
    buffer.push({ serverTick: 21, players: { p: player(210) } });
    buffer.sample(20);
    buffer.sample(22);
    expect(buffer.underruns).toBe(2);
  });

  /** Somebody seen in every tick, 20 times a second as the server sends them, and drawn at 60 frames a second. */
  function drawn(xAt: (tick: number) => number) {
    const buffer = new SnapshotBuffer();
    for (let tick = 0; tick <= 30; tick += 1.5) buffer.push({ serverTick: Math.floor(tick), players: { p: player(xAt(Math.floor(tick))) } });
    return Array.from({ length: 49 }, (_, i) => 3 + i / 2).map((tick) => ({ tick, x: buffer.sample(tick).players.p!.x }));
  }

  it("draws somebody who runs straight on exactly where they were", () => {
    for (const { tick, x } of drawn((t) => 10 * t)) expect(x).toBeCloseTo(10 * tick, 6);
  });

  it("rounds off the moment in which somebody turns back, and is at most 8 units off", () => {
    const back = (tick: number) => 10 * Math.min(tick, 32 - tick);
    const frames = drawn(back);
    for (const { tick, x } of frames) expect(Math.abs(x - back(tick))).toBeLessThanOrEqual(8);
    // At once the speed would change by 10 units a frame.
    const steps = frames.slice(1).map(({ x }, i) => x - frames[i]!.x);
    for (let i = 1; i < steps.length; i++) expect(Math.abs(steps[i]! - steps[i - 1]!)).toBeLessThan(4);
  });

  it("copes with players who come and go, and with nothing at all", () => {
    expect(new SnapshotBuffer().sample(5)).toEqual({ tick: 0, players: {} });
    const buffer = filled();
    buffer.push({ serverTick: 14, players: { q: player(500) } });
    expect(Object.keys(buffer.sample(13).players)).toEqual(["p"]);
    expect(Object.keys(buffer.sample(14.2).players)).toEqual(["q"]);
    expect(buffer.sample(1).tick).toBe(10);
  });

  it("turns the short way round", () => {
    expect(Math.abs(lerpAngle(3, -3, 0.5))).toBeCloseTo(Math.PI);
    expect(lerpAngle(0, 1, 0.5)).toBeCloseTo(0.5);
  });
});

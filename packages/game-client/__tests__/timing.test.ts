/** Fixed input rate, server clock and interpolation (F1-T04, F2-T05, F3-T01 to F3-T03). */
import { TICK_MS, createPlayer } from "@pragyan0000/arena-game-core";
import type { PlayerStateSnapshot } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { FixedTicker, MAX_CATCH_UP_TICKS } from "../src/netcode/FixedTicker.js";
import { ServerClock } from "../src/netcode/ServerClock.js";
import { SnapshotBuffer, lerpAngle } from "../src/netcode/SnapshotBuffer.js";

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

/**
 * Other players move smoothly on the poor-connection profile (F3-T06, FNFR-01):
 * states sent 20 times a second go through the latency simulator, the clock and the
 * snapshot buffer, and every frame of a 60 Hz display is checked.
 */
import { TICK_MS, createPlayer } from "@pragyan0000/arena-game-core";
import type { PlayerStateSnapshot } from "@pragyan0000/arena-protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_INTERP_DELAY_MS, type LatencySettings } from "../src/config.js";
import { DelayLine } from "../src/net/DelayLine.js";
import { ServerClock } from "../src/netcode/ServerClock.js";
import { SnapshotBuffer } from "../src/netcode/SnapshotBuffer.js";
import { FakeHost } from "./fakeHost.js";

const SECONDS = 120;
const FRAME_MS = 1000 / 60;
/** The player walks 10 units per tick, so an even frame moves them by this much. */
const EVEN_STEP = (10 * FRAME_MS) / TICK_MS;

function watch(latency: LatencySettings) {
  const host = new FakeHost();
  const clock = new ServerClock();
  const buffer = new SnapshotBuffer();
  const { id: _id, ...still } = createPlayer("p", 0, 0);
  const at = (tick: number): PlayerStateSnapshot => ({ ...still, name: "Nova", bot: false, x: tick * 10, vx: 10, lastProcessedSeq: 0 });
  const line = new DelayLine<number>(
    latency,
    (serverTick) => {
      clock.patch(serverTick, host.now());
      buffer.push({ serverTick, players: { p: at(serverTick) } });
    },
    host,
  );
  const steps: number[] = [];
  let sent = 0;
  let last: number | undefined;
  for (let frame = 0; frame * FRAME_MS < SECONDS * 1000; frame++) {
    const now = frame * FRAME_MS;
    for (; sent * 50 <= now; sent++) {
      host.advanceTo(sent * 50);
      line.push(Math.floor((sent * 50) / TICK_MS + 1e-6)); // the newest tick when the patch goes out
    }
    host.advanceTo(now);
    const x = buffer.sample(clock.tickAt(now) - DEFAULT_INTERP_DELAY_MS / TICK_MS).players.p?.x;
    if (x !== undefined && last !== undefined && now > 3000) steps.push(x - last);
    last = x;
  }
  const share = (test: (step: number) => boolean) => steps.filter(test).length / steps.length;
  return {
    underrunsPerMinute: (buffer.underruns * 60) / SECONDS,
    /** Frames within 20 % of an even step. */
    even: share((step) => Math.abs(step - EVEN_STEP) <= 0.2 * EVEN_STEP),
    backwards: share((step) => step < -1e-9),
    largest: Math.max(...steps) / EVEN_STEP,
  };
}

describe("other players on a poor connection", () => {
  it("move evenly at 150 ms RTT and 30 ms jitter", () => {
    const seen = watch({ rttMs: 150, jitterMs: 30, stallPercent: 0 });
    expect(seen.even).toBeGreaterThan(0.99);
    expect(seen.underrunsPerMinute).toBe(0);
    expect(seen.backwards).toBe(0);
  });

  it("only hesitate during the stalls when 2 % of the messages stall", () => {
    const seen = watch({ rttMs: 150, jitterMs: 30, stallPercent: 2 });
    // About 24 stalls a minute in this direction, each up to 150 ms long.
    expect(seen.underrunsPerMinute).toBeLessThan(30);
    expect(seen.even).toBeGreaterThan(0.9);
    expect(seen.backwards).toBe(0);
  });
});

/** Fewer pixels on a slow computer, soon enough, and without trying more again and again (F8-T06). */
import { describe, expect, it } from "vitest";
import { LEAST_SHARPNESS, Sharpness } from "../src/fps/Sharpness.js";

interface Computer {
  /** What its graphics take for all the pixels of a frame, at a moment of the match. */
  readonly pixelsMs: (second: number) => number;
  readonly hz?: number;
  /** How long the page works on each frame. */
  readonly busyMs?: number;
}

/** Draws a match. A frame is shown when the display has its next turn after it is done. Returns the late ones, in seconds, and how sharp it was in each second. */
function play({ pixelsMs, hz = 60, busyMs = 5 }: Computer, seconds: number, sharpness = new Sharpness()) {
  const turnMs = 1000 / hz;
  const late: number[] = [];
  const values: number[] = [];
  for (let turn = 1, done = 0; turn * turnMs < seconds * 1000; ) {
    const now = turn * turnMs;
    // Whatever isn't about pixels takes 3 ms.
    done = Math.max(done, now) + 3 + pixelsMs(now / 1000) * sharpness.value ** 2;
    const next = Math.max(turn + 1, Math.ceil(done / turnMs - 1e-6));
    if (next > turn + 1) late.push(now / 1000);
    turn = next;
    sharpness.frame(turn * turnMs, busyMs);
    values[Math.floor(now / 1000)] = sharpness.value;
  }
  return { sharpness, late, values };
}

describe("Sharpness", () => {
  it.each([48, 50, 60, 144])("draws every pixel on a computer that is fast enough, on a display with %i frames a second", (hz) => {
    expect(play({ hz, pixelsMs: () => 3 }, 60)).toMatchObject({ sharpness: { value: 1 }, late: [] });
  });

  it("is fast enough within two seconds on a slow one, and as sharp as it can be", () => {
    // It has 13.7 ms for the pixels: enough for 80 % each way, and with 60 % it would be too careful.
    const { late, values } = play({ pixelsMs: () => 21 }, 6);
    expect(late.filter((second) => second > 2)).toEqual([]);
    expect(values.at(-1)).toBeGreaterThan(0.68);
    expect(values.at(-1)).toBeLessThan(0.81);
  });

  it("tries more pixels only ever more rarely where they are too many", () => {
    const { late } = play({ pixelsMs: () => 21 }, 185);
    // The match is 3 minutes long. After the start, a few short tries.
    expect(late.filter((second) => second > 2).length / 30).toBeLessThan(5);
    expect(late.filter((second) => second > 90).length / 30).toBeLessThan(2);
  });

  it("is sharp again when it was only slow for a while", () => {
    const { values } = play({ pixelsMs: (second) => (second < 8 ? 40 : 8) }, 60);
    expect(values[6]).toBe(LEAST_SHARPNESS);
    expect(values[55]).toBe(1);
  });

  it("doesn't blame the graphics when the processor is busy, with this page or with another program", () => {
    const sharpness = new Sharpness();
    for (let frame = 0, now = 1; frame < 6_000; frame++) {
      // Every third frame takes the page too long, and one in twenty comes late for another reason.
      const busy = frame % 3 === 0 ? 18 : 6;
      now += busy > 16 || frame % 20 === 1 ? 33 : 1000 / 60;
      sharpness.frame(now, busy);
    }
    expect(sharpness.value).toBe(1);
  });

  it("helps a computer that is slow at everything, too", () => {
    expect(play({ pixelsMs: () => 21, busyMs: 14 }, 15).sharpness.value).toBeLessThan(0.81);
  });

  it("stays as sharp when something stops the page now and then", () => {
    const sharpness = new Sharpness();
    for (let frame = 0, now = 1; frame < 6_000; frame++) {
      now += frame % 15 === 5 ? 110 : 1000 / 60;
      sharpness.frame(now, 5);
    }
    expect(sharpness.value).toBe(1);
  });

  it("starts where the last match has ended, and never goes below the least", () => {
    expect(new Sharpness(0.72).value).toBe(0.72);
    expect(play({ pixelsMs: () => 200 }, 60).sharpness.value).toBe(LEAST_SHARPNESS);
  });
});

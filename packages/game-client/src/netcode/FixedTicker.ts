import { TICK_MS } from "@pragyan0000/arena-game-core";

/**
 * Ticks run after one long frame, at most. It is what the server lets a player
 * catch up (6 credits, 200 ms); more would only fill the server's input queue.
 */
export const MAX_CATCH_UP_TICKS = 6;

/**
 * Turns display frames of any length into fixed 30 Hz client ticks (F1-T04,
 * SRS §7.1), so a 144 Hz display sends no more inputs than a 30 Hz one.
 */
export class FixedTicker {
  #lastMs: number | undefined;
  #accumulatedMs = 0;

  /** Ticks to run now. After a pause longer than the limit, the rest of the time is dropped. */
  advance(nowMs: number): number {
    const elapsed = this.#lastMs === undefined ? 0 : Math.max(0, nowMs - this.#lastMs);
    this.#lastMs = nowMs;
    this.#accumulatedMs += elapsed;
    // The tiny allowance keeps rounding errors from delaying a tick by a whole frame.
    const due = Math.floor(this.#accumulatedMs / TICK_MS + 1e-6);
    if (due > MAX_CATCH_UP_TICKS) {
      this.#accumulatedMs = 0;
      return MAX_CATCH_UP_TICKS;
    }
    this.#accumulatedMs = Math.max(0, this.#accumulatedMs - due * TICK_MS);
    return due;
  }

  /** How far into the next tick we are, from 0 to 1. */
  get alpha(): number {
    return Math.min(1, this.#accumulatedMs / TICK_MS);
  }

  /** Starts again from the next frame, with no time to catch up. */
  reset(): void {
    this.#lastMs = undefined;
    this.#accumulatedMs = 0;
  }
}

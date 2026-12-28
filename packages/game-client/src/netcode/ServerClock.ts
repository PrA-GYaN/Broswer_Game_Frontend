import { TICK_MS } from "@pragyan0000/arena-game-core";

/** Weight of a new patch in the smoothed clock. At 20 patches a second it settles in about a second. */
const OFFSET_WEIGHT = 0.05;
/** A patch counts as this late or early at most, so one stall hardly moves the clock. */
const MAX_ERROR_MS = 50;
/** A clock that is further off than this jumps instead of drifting back. */
const SNAP_MS = 500;
/** Time over which the server's tick duration is measured. */
const TICK_TIME_WINDOW_MS = 3000;

/**
 * Estimates the server's current tick (F2-T05, SRS §7.1): the latest serverTick
 * received plus the time since that patch arrived.
 *
 * Jitter moves each patch's arrival, so that estimate jumps with every patch, and
 * everyone drawn by it would stutter. `tickAt` smooths the difference between
 * the two clocks over many patches instead. `latestTickAt` is the plain estimate.
 */
export class ServerClock {
  /** Server time minus local time, in ms. */
  #offsetMs: number | undefined;
  #latest = { tick: 0, atMs: 0 };
  #patches: Array<{ readonly tick: number; readonly atMs: number }> = [];

  patch(serverTick: number, nowMs: number): void {
    const offset = serverTick * TICK_MS - nowMs;
    const error = this.#offsetMs === undefined ? Infinity : offset - this.#offsetMs;
    this.#offsetMs = Math.abs(error) > SNAP_MS ? offset : this.#offsetMs! + Math.max(-MAX_ERROR_MS, Math.min(MAX_ERROR_MS, error)) * OFFSET_WEIGHT;
    this.#latest = { tick: serverTick, atMs: nowMs };
    this.#patches.push(this.#latest);
    while (nowMs - this.#patches[0]!.atMs > TICK_TIME_WINDOW_MS) this.#patches.shift();
  }

  tickAt(nowMs: number): number {
    return this.#offsetMs === undefined ? 0 : Math.max(0, (nowMs + this.#offsetMs) / TICK_MS);
  }

  latestTickAt(nowMs: number): number {
    return this.#latest.tick + (nowMs - this.#latest.atMs) / TICK_MS;
  }

  /**
   * Duration of a server tick in ms, as seen from here: 33.3 on a healthy server and
   * more on one that can't keep up. The server doesn't send its own measurement.
   */
  get serverTickMs(): number | undefined {
    const first = this.#patches[0];
    const last = this.#patches.at(-1);
    return first && last && last.tick > first.tick ? (last.atMs - first.atMs) / (last.tick - first.tick) : undefined;
  }

  reset(): void {
    this.#offsetMs = undefined;
    this.#patches = [];
  }
}

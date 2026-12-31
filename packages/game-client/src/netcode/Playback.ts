import { TICK_MS } from "@pragyan0000/arena-game-core";
import { MAX_EXTRAPOLATION_TICKS } from "./SnapshotBuffer.js";

/** The way back to the tick that should be drawn takes about this long. */
const CATCH_UP_MS = 200;
/** Time for the others never runs faster than this, however far they are behind. */
const FASTEST = 2.5;
/** From standing still to the usual speed. */
const SPEED_UP_MS = 80;
/** With less than about this left to draw, it slows down. */
const BRAKING_MS = 50;
/** If it is off by more than this it jumps. What happened meanwhile is too old to be watched. */
const JUMP_MS = 1000;

/**
 * The server tick at which the other players are drawn. It follows the one that should be
 * drawn, but never jumps to it: when the states stop coming, time for the others slows down
 * until it stands still, and afterwards it runs faster until it has caught up. Everybody then
 * hurries along the way they really took, where they would otherwise stop dead and be
 * somewhere else in the next frame. Their shots stay in step with them, and so does
 * `viewTick`, by which the server judges the player's own.
 */
export class Playback {
  #tick: number | undefined;
  /** How fast time runs for the others. 1 is as fast as for the player. */
  #speed = 1;

  get tick(): number {
    return this.#tick ?? 0;
  }

  /** Moves on by one frame. `wanted` is the tick that should be drawn now, `newest` that of the last state. */
  advance(wanted: number, newest: number, elapsedMs: number): void {
    const end = newest + MAX_EXTRAPOLATION_TICKS;
    const elapsed = elapsedMs / TICK_MS;
    const behindMs = this.#tick === undefined ? Infinity : (wanted - elapsed - this.#tick) * TICK_MS;
    if (Math.abs(behindMs) > JUMP_MS) {
      this.#tick = Math.max(0, Math.min(wanted, end));
      this.#speed = 1;
      return;
    }
    const speed = Math.min(FASTEST, this.#speed + elapsedMs / SPEED_UP_MS, Math.max(0, 1 + behindMs / CATCH_UP_MS));
    const left = Math.max(0, end - this.#tick!) * (1 - Math.exp(-elapsedMs / BRAKING_MS));
    const step = Math.min(speed * elapsed, left);
    this.#tick! += step;
    if (elapsed > 0) this.#speed = step / elapsed;
  }

  reset(): void {
    this.#tick = undefined;
    this.#speed = 1;
  }
}

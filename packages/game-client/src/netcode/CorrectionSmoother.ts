import { PLAYER_RADIUS } from "@pragyan0000/arena-game-core";

/** After this time about 95 % of a correction is gone (SRS §7.4). */
export const SMOOTHING_MS = 100;
/** A correction of more than one player's width is shown at once. */
export const SNAP_DISTANCE = 2 * PLAYER_RADIUS;

/**
 * Hides small corrections of the player's own position (F2-T03). The simulated
 * position moves at once; this is the offset that keeps the drawn one where it
 * was, and it fades to nothing.
 */
export class CorrectionSmoother {
  #x = 0;
  #y = 0;

  get x(): number {
    return this.#x;
  }
  get y(): number {
    return this.#y;
  }

  /** The simulated position jumped by (-dx, -dy): `dx, dy` is where it was minus where it is. */
  absorb(dx: number, dy: number): void {
    this.#x += dx;
    this.#y += dy;
    if (Math.hypot(this.#x, this.#y) > SNAP_DISTANCE) this.reset();
  }

  fade(elapsedMs: number): void {
    const left = Math.exp((-3 * elapsedMs) / SMOOTHING_MS);
    this.#x *= left;
    this.#y *= left;
  }

  reset(): void {
    this.#x = 0;
    this.#y = 0;
  }
}

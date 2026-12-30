import type { Vec3 } from "@pragyan0000/arena-game-core";
import { SMOOTHING_MS } from "../netcode/CorrectionSmoother.js";
import { ZERO, lengthOf, plus, times } from "./vectors.js";

/**
 * A larger correction than this is shown at once. More than in Classic: somebody who runs on
 * while a door closes in front of them is put back by up to a round trip of running, and one
 * smooth step back is easier on the eyes than a jump (F10 AC6).
 */
export const SNAP_DISTANCE_3D = 120;

/** CorrectionSmoother in 3D: hides small corrections of the player's own position, so that the camera doesn't shake (F8-T05). */
export class PositionSmoother {
  offset: Vec3 = ZERO;

  /** `jump` is where the simulated position was minus where it is. */
  absorb(jump: Vec3): void {
    this.offset = plus(this.offset, jump);
    if (lengthOf(this.offset) > SNAP_DISTANCE_3D) this.offset = ZERO;
  }

  fade(elapsedMs: number): void {
    this.offset = times(this.offset, Math.exp((-3 * elapsedMs) / SMOOTHING_MS));
  }
}

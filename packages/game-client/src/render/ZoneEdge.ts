/** The edge takes this long to its next place. */
const MOVE_MS = 700;

/**
 * Where the edge of the zone is drawn. In the game it is somewhere else from one tick to the
 * next. Drawn like that a wall would appear out of nothing, so here it closes in. The page's
 * warning to somebody who is outside doesn't wait for it.
 */
export class ZoneEdge {
  #from = 0;
  #to = 0;
  #sinceMs = -Infinity;

  /** The radius to draw. `radius` is the one in the game. */
  radiusAt(radius: number, nowMs: number): number {
    if (radius !== this.#to) {
      // The first zone of a match is simply there.
      this.#from = this.#to > 0 && radius > 0 ? this.#drawn(nowMs) : radius;
      this.#to = radius;
      this.#sinceMs = nowMs;
    }
    return this.#drawn(nowMs);
  }

  #drawn(nowMs: number): number {
    const t = Math.min(1, (nowMs - this.#sinceMs) / MOVE_MS);
    return this.#from + (this.#to - this.#from) * t * t * (3 - 2 * t);
  }
}

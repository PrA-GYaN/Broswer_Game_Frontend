/** Without trouble for this long, the delay goes down again. */
const WINDOW_MS = 10_000;
/** So many of the latest states in that time are ignored: a rare stall isn't worth a delay for everything else. */
const IGNORED = 2;
/** Kept in hand on top of what was needed. */
const MARGIN_MS = 10;
/** Time for the others seems to run this much slower while the delay grows, and faster while it shrinks. Nobody sees that. */
const GROWTH = 0.1;
const SHRINKING = 0.02;

/**
 * How far in the past the other players are drawn. A server that sends its states evenly
 * needs the least, `leastMs`. One on a busy computer, or behind a poor connection, sends some
 * of them late; with a fixed delay everybody would stop and jump each time. This one grows
 * until those states are in time as well, up to `mostMs`.
 */
export class InterpDelay {
  #ms: number;
  #needs: Array<{ readonly atMs: number; readonly ms: number }> = [];

  constructor(
    private readonly leastMs: number,
    private readonly mostMs: number,
  ) {
    this.#ms = leastMs;
  }

  get ms(): number {
    return this.#ms;
  }

  /** A state has arrived, and with a shorter delay than `neededMs` the one before it would have run out. */
  stateArrived(neededMs: number, nowMs: number): void {
    this.#needs.push({ atMs: nowMs, ms: neededMs });
    while (nowMs - this.#needs[0]!.atMs > WINDOW_MS) this.#needs.shift();
  }

  /** Moves a little towards the delay that is needed. Call it once a frame. */
  advance(elapsedMs: number): void {
    const needed = this.#needs.map(({ ms }) => ms).sort((a, b) => b - a)[IGNORED] ?? 0;
    const target = Math.min(this.mostMs, Math.max(this.leastMs, needed + MARGIN_MS));
    this.#ms += Math.min(GROWTH * elapsedMs, Math.max(-SHRINKING * elapsedMs, target - this.#ms));
  }

  /** After a reconnection. The delay itself stays: it is probably the same server and network. */
  reset(): void {
    this.#needs = [];
  }
}

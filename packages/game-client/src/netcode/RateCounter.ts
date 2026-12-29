/** Counts events in the last second, for the debug overlay. */
export class RateCounter {
  #times: number[] = [];

  add(nowMs: number): void {
    this.#times.push(nowMs);
    this.#trim(nowMs);
  }

  perSecond(nowMs: number): number {
    this.#trim(nowMs);
    return this.#times.length;
  }

  #trim(nowMs: number): void {
    while (this.#times.length > 0 && nowMs - this.#times[0]! >= 1000) this.#times.shift();
  }
}

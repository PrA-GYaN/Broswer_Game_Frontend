import type { DelayLineHost } from "../src/net/DelayLine.js";

/** A clock and timers that only move when told to, and repeatable random numbers. */
export class FakeHost implements DelayLineHost {
  #now = 0;
  #seed = 1;
  #timers: Array<{ at: number; run: () => void }> = [];
  /** Timers fire this much before their time, as browsers sometimes do. */
  earlyMs = 0;

  now = () => this.#now;
  random = () => {
    this.#seed = (Math.imul(this.#seed, 48271) >>> 0) % 0x7fffffff;
    return this.#seed / 0x7fffffff;
  };
  schedule = (run: () => void, delayMs: number) => void this.#timers.push({ at: this.#now + Math.max(delayMs - this.earlyMs, 0.1), run });

  advanceTo(time: number): void {
    for (;;) {
      const next = this.#timers.filter(({ at }) => at <= time).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.#timers.splice(this.#timers.indexOf(next), 1);
      this.#now = Math.max(this.#now, next.at);
      next.run();
    }
    this.#now = time;
  }
}

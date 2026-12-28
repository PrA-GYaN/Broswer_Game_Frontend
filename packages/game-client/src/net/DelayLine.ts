import type { LatencySettings } from "../config.js";

/** What a DelayLine needs from its surroundings. Tests replace it with a clock they control. */
export interface DelayLineHost {
  now(): number;
  schedule(run: () => void, delayMs: number): void;
  random(): number;
}

export const browserHost: DelayLineHost = {
  now: () => performance.now(),
  schedule: (run, delayMs) => void setTimeout(run, delayMs),
  random: () => Math.random(),
};

/**
 * One direction of the latency simulator (F2-T06, F2-T07, SRS §7.7).
 *
 * Every message is delivered exactly once and in the order it was sent, whatever
 * the settings: a WebSocket runs over TCP, and losing one Colyseus patch would
 * corrupt the client's state. So a message is never due before the one ahead of
 * it, and a stall holds everything behind it too, as a TCP retransmission does.
 */
export class DelayLine<T> {
  readonly #deliver: (message: T) => void;
  readonly #settings: LatencySettings;
  readonly #host: DelayLineHost;
  #queue: Array<{ readonly message: T; readonly dueAt: number }> = [];
  #lastDueAt = -Infinity;
  #armed = false;

  constructor(settings: LatencySettings, deliver: (message: T) => void, host: DelayLineHost = browserHost) {
    this.#settings = settings;
    this.#deliver = deliver;
    this.#host = host;
  }

  get size(): number {
    return this.#queue.length;
  }

  push(message: T): void {
    const { rttMs, jitterMs, stallPercent } = this.#settings;
    const jitter = (this.#host.random() * 2 - 1) * jitterMs;
    const stall = this.#host.random() * 100 < stallPercent ? rttMs : 0;
    const now = this.#host.now();
    const dueAt = Math.max(this.#lastDueAt, now + Math.max(0, rttMs / 2 + jitter) + stall);
    this.#lastDueAt = dueAt;
    this.#queue.push({ message, dueAt });
    this.#arm();
  }

  /** Delivers everything still waiting, now and in order. For a connection that has closed. */
  flush(): void {
    const waiting = this.#queue;
    this.#queue = [];
    this.#lastDueAt = -Infinity;
    for (const { message } of waiting) this.#deliver(message);
  }

  /** Forgets everything still waiting: it was on its way over a connection that is gone. */
  discard(): void {
    this.#queue = [];
    this.#lastDueAt = -Infinity;
  }

  /** One timer at a time, for the message in front. */
  #arm(): void {
    const next = this.#queue[0];
    if (this.#armed || !next) return;
    this.#armed = true;
    this.#host.schedule(() => {
      this.#armed = false;
      // Timers may fire a little early, so half a millisecond counts as due.
      const now = this.#host.now() + 0.5;
      while (this.#queue.length > 0 && this.#queue[0]!.dueAt <= now) this.#deliver(this.#queue.shift()!.message);
      this.#arm();
    }, Math.max(0, next.dueAt - this.#host.now()));
  }
}

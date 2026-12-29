/** Weight of a new RTT sample (the classic TCP value). The server uses the same one. */
export const RTT_WEIGHT = 0.125;

/** An exponentially weighted moving average, for the RTT (F2-T04). Undefined until the first sample. */
export class Ewma {
  #value: number | undefined;

  constructor(readonly weight: number = RTT_WEIGHT) {}

  get value(): number | undefined {
    return this.#value;
  }

  add(sample: number): void {
    this.#value = this.#value === undefined ? sample : this.#value + this.weight * (sample - this.#value);
  }

  reset(): void {
    this.#value = undefined;
  }
}

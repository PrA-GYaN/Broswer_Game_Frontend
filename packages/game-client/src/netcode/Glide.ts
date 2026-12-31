/** The drawn speed changes over about twice this time. */
const GLIDE_MS = 45;
/** Nobody gets this far within a frame. They have been put somewhere else, and are shown there. */
const JUMP = 100;

/**
 * One coordinate of the player's own place on the screen. In the game they run at full speed from
 * one tick to the next, and stop and turn back as suddenly. The picture jerks with every key
 * when it is drawn like that. Here the speed changes softly, as if on a spring: whoever stands still
 * or runs straight on is drawn exactly where they are, and for a tenth of a second after a
 * start or a stop they are at most 5 units behind, or 10 after turning back. That is less
 * than what a tick makes, so the keys don't feel slow.
 */
export class Glide {
  #at: number | undefined;
  /** In units a ms. */
  #speed = 0;
  /** How far the drawn place is behind, and how fast that changes. */
  #lag = 0;
  #lagSpeed = 0;

  /** Where to draw somebody who is at `at`, `elapsedMs` after the last call. */
  follow(at: number, elapsedMs: number): number {
    if (this.#at === undefined || Math.abs(at - this.#at) > JUMP) {
      this.#at = at;
      this.#speed = this.#lag = this.#lagSpeed = 0;
      return at;
    }
    if (elapsedMs <= 0) return at - this.#lag;
    const speed = (at - this.#at) / elapsedMs;
    const lagSpeed = this.#lagSpeed + speed - this.#speed;
    this.#at = at;
    this.#speed = speed;
    // A spring that is damped just enough not to swing, worked out exactly, so that it is the same at any frame rate.
    const pull = (lagSpeed + this.#lag / GLIDE_MS) * elapsedMs;
    const left = Math.exp(-elapsedMs / GLIDE_MS);
    this.#lag = (this.#lag + pull) * left;
    this.#lagSpeed = (lagSpeed - pull / GLIDE_MS) * left;
    return at - this.#lag;
  }
}

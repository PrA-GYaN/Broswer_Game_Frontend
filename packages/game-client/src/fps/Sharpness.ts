/** A slow computer draws fewer pixels, and never less than this part of them each way. */
export const LEAST_SHARPNESS = 0.6;
/** What a frame should take. */
const FRAME_MS = 1000 / 60;
/** One that takes longer is late, on every display with at least 40 frames a second. */
const LATE_MS = 26;
/** It decides every half second. */
const FRAMES_WATCHED = 30;
/** With more late ones among them the picture is seen to stutter. */
const MOST_LATE = 3;
/** After this long at work on a frame the page itself is late. */
const BUSY_MS = 12;
/** So many of those are left out. If there are more, the computer is slow altogether, and fewer pixels may help it after all. */
const MOST_BUSY = 2 * FRAMES_WATCHED;
/** A longer frame counts as this one. Something else has stopped the page then, and it isn't always so slow. */
const LONGEST_FRAME_MS = 50;
/** After 6 s without stutter it tries more pixels. */
const FIRST_WAIT = 12;
/** After several tries that were too much, only every 7 minutes. */
const LONGEST_WAIT = 800;
const STEP_UP = 1.08;

/**
 * The part of the pixels each way that this computer can draw in time: fewer if it is too slow
 * for all of them, and more again if it has long been fast enough. Trying more costs half a second
 * of slow frames when it is too much, so after every such try it waits twice as long.
 */
export class Sharpness {
  #count = 0;
  #late = 0;
  #busy = 0;
  #sumMs = 0;
  #lastMs = 0;
  #calm = 0;
  #wait = FIRST_WAIT;
  /** The last change was one for more pixels. */
  #hasTried = false;

  constructor(public value = 1) {}

  /** Call it once a frame. `busyMs` is how long the page has worked on the last one. */
  frame(nowMs: number, busyMs: number): void {
    const elapsed = nowMs - this.#lastMs;
    this.#lastMs = nowMs;
    // A hidden page, or the start.
    if (elapsed <= 0 || elapsed > 250) return;
    // A frame that is late because of the processor says nothing about the graphics, and wouldn't be faster with fewer pixels.
    if (busyMs > BUSY_MS && ++this.#busy <= MOST_BUSY) return;
    this.#sumMs += Math.min(elapsed, LONGEST_FRAME_MS);
    if (elapsed > LATE_MS) this.#late++;
    if (++this.#count < FRAMES_WATCHED) return;
    const [mean, late] = [this.#sumMs / this.#count, this.#late];
    this.#count = this.#busy = this.#sumMs = this.#late = 0;
    if (late > MOST_LATE) this.#drawLess(mean);
    else if (late <= 1 && this.value < 1 && ++this.#calm >= this.#wait) this.#drawMore();
  }

  #drawLess(mean: number): void {
    if (this.#hasTried) {
      this.#wait = Math.min(LONGEST_WAIT, 2 * this.#wait);
      this.value /= STEP_UP;
    } else {
      // What a frame takes goes with the number of pixels, and that is the square of this.
      this.value *= Math.min(0.94, Math.sqrt(FRAME_MS / mean));
    }
    this.value = Math.max(LEAST_SHARPNESS, this.value);
    this.#hasTried = false;
    this.#calm = 0;
  }

  #drawMore(): void {
    this.value = Math.min(1, this.value * STEP_UP);
    this.#hasTried = true;
    this.#calm = 0;
  }
}

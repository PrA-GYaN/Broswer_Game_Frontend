import type { PlayerInput3d } from "@pragyan0000/arena-game-core";
import { Action3d } from "@pragyan0000/arena-protocol";
import { moveAlong, turned, type Look } from "./look.js";

type Key = "forward" | "back" | "left" | "right" | "jump" | "reload" | "use" | "fire" | "scope";

/** By position on the keyboard, so WASD is the same four keys on every layout. */
const KEYS: Readonly<Record<string, Key>> = { KeyW: "forward", KeyS: "back", KeyA: "left", KeyD: "right", Space: "jump", KeyR: "reload", KeyE: "use" };
const BUTTONS: Readonly<Record<number, Key>> = { 0: "fire", 2: "scope" };

/**
 * Mouse look and keys of the 3D mode (F8-T04). Clicking the canvas locks the mouse, and
 * the browser releases it on Esc. Without the lock nothing here moves the player.
 */
export class FpsControls {
  look: Look = { yaw: 0, pitch: 0 };
  sensitivity = 1;
  /** How much larger the scope shows everything. The mouse gets as much slower. */
  zoom = 1;
  readonly #canvas: HTMLCanvasElement;
  readonly #held = new Set<Key>();
  /** Pressed since the last tick, so that a short tap still counts. */
  readonly #tapped = new Set<Key>();
  readonly #listeners = new AbortController();

  constructor(canvas: HTMLCanvasElement, onLockChange: () => void) {
    this.#canvas = canvas;
    const { signal } = this.#listeners;
    canvas.addEventListener("click", () => this.lock(), { signal });
    document.addEventListener(
      "pointerlockchange",
      () => {
        this.#releaseAll();
        onLockChange();
      },
      { signal },
    );
    document.addEventListener(
      "mousemove",
      ({ movementX, movementY }) => {
        if (this.locked) this.look = turned(this.look, movementX, movementY, this.sensitivity / this.zoom);
      },
      { signal },
    );
    window.addEventListener(
      "keydown",
      (event) => {
        const key = KEYS[event.code];
        if (!key || !this.locked || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        if (event.repeat) return;
        this.#held.add(key);
        this.#tapped.add(key);
      },
      { signal },
    );
    canvas.addEventListener(
      "mousedown",
      ({ button }) => {
        const key = BUTTONS[button];
        // The click that locks the mouse is not a shot.
        if (!key || !this.locked) return;
        this.#held.add(key);
        this.#tapped.add(key);
      },
      { signal },
    );
    canvas.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
    window.addEventListener("mouseup", ({ button }) => BUTTONS[button] && this.#held.delete(BUTTONS[button]), { signal });
    window.addEventListener("keyup", ({ code }) => KEYS[code] && this.#held.delete(KEYS[code]), { signal });
    window.addEventListener("blur", () => this.#releaseAll(), { signal });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.#canvas;
  }

  /** The keys that count for the next tick, to notice a change. */
  get pressed(): string {
    return [...new Set([...this.#held, ...this.#tapped])].sort().join();
  }

  /** Must be called from a click. */
  lock(): void {
    if (this.locked) return;
    // Browsers refuse for about a second after Esc. The next click works. Older ones return nothing.
    void Promise.resolve(this.#canvas.requestPointerLock()).catch(() => undefined);
  }

  /** Gives the mouse back to the page. */
  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  /** The input for one tick. Taps are used up. */
  take(): PlayerInput3d {
    const input = this.peek();
    this.#tapped.clear();
    return input;
  }

  /** What the next tick will use. */
  peek(): PlayerInput3d {
    const on = (key: Key) => Number(this.#held.has(key) || this.#tapped.has(key));
    const { yaw, pitch } = this.look;
    return {
      move: moveAlong(yaw, on("forward") - on("back"), on("right") - on("left")),
      yaw,
      pitch,
      actions:
        on("fire") * Action3d.FIRE +
        on("reload") * Action3d.RELOAD +
        on("jump") * Action3d.JUMP +
        on("scope") * Action3d.SCOPE +
        // Once per press: held down, it would open and close the door again and again.
        Number(this.#tapped.has("use")) * Action3d.USE,
    };
  }

  dispose(): void {
    this.#listeners.abort();
    this.unlock();
  }

  #releaseAll(): void {
    this.#held.clear();
    this.#tapped.clear();
  }
}

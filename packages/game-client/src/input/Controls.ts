import { Action, type InputMsg } from "@pragyan0000/arena-protocol";

type Axis = InputMsg["move"]["x"];
export interface HeldControls {
  readonly move: { readonly x: Axis; readonly y: Axis };
  /** Bitmask of `Action`. */
  readonly actions: number;
}

type Control = "up" | "down" | "left" | "right" | "fire" | "dash" | "shield" | "reload";

/** By position on the keyboard, so WASD is the same four keys on every layout. */
const KEYS: Readonly<Record<string, Control>> = {
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
  Space: "dash",
  KeyR: "reload",
  ShiftLeft: "shield",
  ShiftRight: "shield",
};

/**
 * Which controls are held (F1-T03, SRS §3): WASD, click, Space, Shift and R. A key
 * tapped between two ticks still counts for the next one.
 */
export class ControlState {
  readonly #held = new Set<Control>();
  readonly #tapped = new Set<Control>();

  press(control: Control): void {
    this.#held.add(control);
    this.#tapped.add(control);
  }

  release(control: Control): void {
    this.#held.delete(control);
  }

  /** For when the window loses focus: the key-up events go elsewhere. */
  releaseAll(): void {
    this.#held.clear();
    this.#tapped.clear();
  }

  /** What the next tick will use. */
  peek(): HeldControls {
    const on = (control: Control) => this.#held.has(control) || this.#tapped.has(control);
    return {
      move: { x: axis(on("left"), on("right")), y: axis(on("up"), on("down")) },
      actions: (on("fire") ? Action.FIRE : 0) | (on("dash") ? Action.DASH : 0) | (on("shield") ? Action.SHIELD : 0) | (on("reload") ? Action.RELOAD : 0),
    };
  }

  /** The controls for one tick. Taps are used up. */
  take(): HeldControls {
    const controls = this.peek();
    this.#tapped.clear();
    return controls;
  }
}

function axis(negative: boolean, positive: boolean): Axis {
  if (negative === positive) return 0;
  return negative ? -1 : 1;
}

/** Feeds the browser's keyboard and mouse events into a ControlState. */
export class Controls {
  readonly state = new ControlState();
  /** The mouse in CSS pixels from the top left of the canvas. Undefined until it moves. */
  pointer: { readonly x: number; readonly y: number } | undefined;
  readonly #listeners = new AbortController();

  constructor(canvas: HTMLCanvasElement) {
    const { signal } = this.#listeners;
    window.addEventListener(
      "keydown",
      (event) => {
        const control = KEYS[event.code];
        // Leave browser shortcuts and focused buttons alone: Space presses those.
        if (!control || event.ctrlKey || event.metaKey || event.altKey || isInteractive(event.target)) return;
        event.preventDefault();
        if (!event.repeat) this.state.press(control);
      },
      { signal },
    );
    window.addEventListener("keyup", (event) => KEYS[event.code] && this.state.release(KEYS[event.code]!), { signal });
    window.addEventListener("blur", () => this.state.releaseAll(), { signal });
    window.addEventListener(
      "pointermove",
      (event) => {
        const { left, top } = canvas.getBoundingClientRect();
        this.pointer = { x: event.clientX - left, y: event.clientY - top };
      },
      { signal },
    );
    canvas.addEventListener("pointerdown", (event) => event.button === 0 && this.state.press("fire"), { signal });
    window.addEventListener("pointerup", (event) => event.button === 0 && this.state.release("fire"), { signal });
    canvas.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  }

  dispose(): void {
    this.#listeners.abort();
  }
}

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button, a, input, textarea, select") !== null;
}

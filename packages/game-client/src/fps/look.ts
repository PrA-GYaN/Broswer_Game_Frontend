/** Where the player looks, and what the keys mean from there (F8-T04). Pure functions; the angles are game-core's. */
import { MAX_PITCH, type PlayerInput3d } from "@pragyan0000/arena-game-core";

export interface Look {
  /** Left-right, in [-π, π]: 0 is +x, and it grows to the right, towards +z. */
  readonly yaw: number;
  /** Up-down, in [-MAX_PITCH, MAX_PITCH]: up is positive. */
  readonly pitch: number;
}

/** Radians for each pixel the mouse moves, at sensitivity 1: a full turn is about 2900 pixels. */
const RADIANS_PER_PIXEL = 0.0022;

/** The look after the mouse has moved by so many pixels, to the right and down. */
export function turned({ yaw, pitch }: Look, right: number, down: number, sensitivity: number): Look {
  const perPixel = RADIANS_PER_PIXEL * sensitivity;
  return {
    yaw: wrapped(yaw + right * perPixel),
    pitch: Math.min(MAX_PITCH, Math.max(-MAX_PITCH, pitch - down * perPixel)),
  };
}

/** The keys' direction on the map: `forward` and `right` are -1, 0 or 1. Looking up or down doesn't slow anybody. */
export function moveAlong(yaw: number, forward: number, right: number): PlayerInput3d["move"] {
  // Diagonally both keys together are 1 long, as the server would make them.
  const size = Math.max(1, Math.hypot(forward, right));
  const [f, r] = [forward / size, right / size];
  return { x: Math.cos(yaw) * f - Math.sin(yaw) * r, z: Math.sin(yaw) * f + Math.cos(yaw) * r };
}

function wrapped(angle: number): number {
  const turns = Math.round(angle / (2 * Math.PI));
  return angle - turns * 2 * Math.PI;
}

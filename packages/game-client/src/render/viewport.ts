import { ARENA_HEIGHT, ARENA_WIDTH } from "@pragyan0000/arena-game-core";

export interface Viewport {
  readonly scale: number;
  readonly left: number;
  readonly top: number;
}

/**
 * Fits the whole arena into the window without stretching it. Everyone sees the
 * same area whatever their screen, and what is left over is border.
 */
export function fitArena(width: number, height: number): Viewport {
  const scale = Math.min(width / ARENA_WIDTH, height / ARENA_HEIGHT);
  return { scale, left: (width - ARENA_WIDTH * scale) / 2, top: (height - ARENA_HEIGHT * scale) / 2 };
}

export function toWorld({ scale, left, top }: Viewport, point: { readonly x: number; readonly y: number }): { x: number; y: number } {
  return { x: (point.x - left) / scale, y: (point.y - top) / scale };
}

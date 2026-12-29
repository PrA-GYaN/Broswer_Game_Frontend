/** What Classic's PixiJS renderer and the 3D mode's Three.js renderer have in common (R3D-01). */
export interface ArenaRenderer {
  readonly canvas: HTMLCanvasElement;
  /** Fits the picture to the window. Call it first in every frame. */
  layout(): void;
  render(nowMs: number): void;
  /** Frees the graphics card's memory and removes the canvas. */
  destroy(): void;
}

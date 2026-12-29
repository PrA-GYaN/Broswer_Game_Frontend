/** The two modes as the player reads about them, and the one they have picked (F9-T05). */
import { CORE_MODE, DEFAULT_MODE, FPS_MODE, type GameMode } from "@arena/game-client/access";

/** The mode offered first comes first. */
export const MODES: readonly GameMode[] = [DEFAULT_MODE, ...[FPS_MODE, CORE_MODE].filter((mode) => mode !== DEFAULT_MODE)];

const TEXTS: Readonly<Record<string, { readonly name: string; readonly about: string }>> = {
  [FPS_MODE]: { name: "3D", about: "First person, with walls, ramps and jumping. Guns only" },
  [CORE_MODE]: { name: "Classic", about: "Seen from above, with dash. Guns or the laser" },
};
export const modeName = (mode: GameMode): string => TEXTS[mode]?.name ?? mode;
export const aboutMode = (mode: GameMode): string => TEXTS[mode]?.about ?? "";

const STORAGE_KEY = "arena.mode";
/** In memory too, for browsers that don't allow storage. */
let picked: GameMode = DEFAULT_MODE;

export function chosenMode(): GameMode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return MODES.find((mode) => mode === stored) ?? picked;
  } catch {
    return picked;
  }
}

export function rememberMode(mode: GameMode): void {
  picked = mode;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // It counts until the page is closed.
  }
}

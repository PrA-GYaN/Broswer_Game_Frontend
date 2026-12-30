/** What the keys do in each mode, for the home page and the menu during a match. */
import { FPS_MODE, type GameMode } from "@arena/game-client/access";

export type Control = readonly [keys: readonly string[], action: string];

const MOVE: Control = [["W", "A", "S", "D"], "Move"];
const RELOAD: Control = [["R"], "Reload"];
const IN_3D: readonly Control[] = [MOVE, [["Mouse"], "Look around, and click to fire"], [["Right click"], "Look through the sniper’s scope"], [["Space"], "Jump"], RELOAD, [["E"], "Open or close a door"], [["Esc"], "Menu"]];
const IN_CLASSIC: readonly Control[] = [MOVE, [["Mouse"], "Aim, and click to fire"], [["Space"], "Dash"], [["Shift"], "Shield (laser only)"], RELOAD, [["Esc"], "Menu"]];

export const controlsOf = (mode: GameMode) => (mode === FPS_MODE ? IN_3D : IN_CLASSIC);

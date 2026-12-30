import { GUNS_3D, MAX_HP, isOutsideZone3d, map3dById, type PlayerState3d } from "@pragyan0000/arena-game-core";
import type { Arena3dStateSnapshot, MatchSummary } from "@pragyan0000/arena-protocol";
import { ability, ammoOf, viewMatchWith, type MatchView } from "../view.js";

/** viewMatch for the 3D mode. The arguments mean the same. */
export function viewMatch3d(state: Arena3dStateSnapshot, tick: number, selfId: string, self: PlayerState3d | undefined, predictedTick: number, summary?: MatchSummary): MatchView {
  const view = viewMatchWith(
    self && {
      hp: self.hp,
      maxHp: MAX_HP,
      alive: self.alive,
      weapon: self.weapon,
      ammo: ammoOf(self, GUNS_3D[self.weapon], predictedTick),
      fire: ability(self.fireReadyAt, predictedTick, GUNS_3D[self.weapon].fireIntervalTicks),
      outsideZone: state.phase === "playing" && self.alive && isOutsideZone3d(state.zone, self),
      dash: undefined,
      shield: undefined,
      shielded: false,
    },
    state,
    tick,
    selfId,
    summary,
  );
  return { ...view, mapName: map3dById(state.mapId)?.name };
}

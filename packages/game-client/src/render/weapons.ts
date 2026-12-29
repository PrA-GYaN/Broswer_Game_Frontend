/** How each weapon looks in the arena (F7-T05). The rules are in game-core. */
import type { GunId, WeaponId } from "@pragyan0000/arena-game-core";

export interface WeaponLook {
  /** Of the barrel, from the player's centre. */
  readonly length: number;
  readonly width: number;
  /** How far the barrel jumps back with a shot, in units. */
  readonly kick: number;
}
export const WEAPON_LOOKS: Readonly<Record<WeaponId, WeaponLook>> = {
  laser: { length: 26, width: 10, kick: 0 },
  pistol: { length: 25, width: 7, kick: 4 },
  smg: { length: 30, width: 8, kick: 3 },
  shotgun: { length: 32, width: 12, kick: 9 },
  sniper: { length: 44, width: 6, kick: 11 },
};

export interface BulletLook {
  readonly radius: number;
  /** Longest trail, in units. */
  readonly trail: number;
  readonly impact: number;
}
export const BULLET_LOOKS: Readonly<Record<GunId, BulletLook>> = {
  pistol: { radius: 4, trail: 36, impact: 11 },
  smg: { radius: 3, trail: 26, impact: 8 },
  shotgun: { radius: 3, trail: 16, impact: 8 },
  sniper: { radius: 5, trail: 130, impact: 18 },
};

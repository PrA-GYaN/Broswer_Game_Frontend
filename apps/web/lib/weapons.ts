/** The weapons as the player reads about them, and the one they have picked (F7-T01). */
import { DEFAULT_GUN, DEFAULT_WEAPON, FPS_MODE, WEAPONS, gunSchema, weaponSchema, type GameMode, type Weapon } from "@arena/game-client/access";

export const WEAPON_TEXTS: Readonly<Record<Weapon, { readonly name: string; readonly strength: string; readonly weakness: string }>> = {
  laser: { name: "Laser", strength: "Hits instantly, and you have a shield", weakness: "Short range" },
  pistol: { name: "Pistol", strength: "Accurate, quick to reload", weakness: "Low damage" },
  smg: { name: "SMG", strength: "Very fast fire", weakness: "Weak bullets, inaccurate, short range" },
  shotgun: { name: "Shotgun", strength: "Deadly up close", weakness: "Useless far away, slow to reload" },
  sniper: { name: "Sniper", strength: "Fast bullet, long range, high damage", weakness: "Very slow to fire, weak up close" },
};

/** What is different in 3D, where shots hit at once. */
const TEXTS_3D: Partial<Record<Weapon, { readonly strength: string; readonly weakness: string }>> = {
  pistol: { strength: "Accurate at any distance, quick to reload", weakness: "Slow to win without hits to the head" },
  smg: { strength: "Very fast fire, the best on the move", weakness: "Weak and hard to control far away" },
  sniper: { strength: "The same high damage at any distance", weakness: "Very slow to fire, wild without its scope" },
};
export const weaponTexts = (weapon: Weapon, mode: GameMode) => ({ ...WEAPON_TEXTS[weapon], ...(mode === FPS_MODE && TEXTS_3D[weapon]) });

const STORAGE_KEY = "arena.weapon";
/** In memory too, for browsers that don't allow storage. */
let picked: Weapon | undefined;

/** The last choice. Undefined: they have never picked one. */
export function rememberedWeapon(): Weapon | undefined {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return weaponSchema.safeParse(stored).data ?? picked;
  } catch {
    return picked;
  }
}
/** There is no laser in 3D. */
export const weaponsOf = (mode: GameMode): readonly Weapon[] => (mode === FPS_MODE ? gunSchema.options : WEAPONS);
/** The last choice if the mode has it, and otherwise the mode's first weapon. */
export function chosenWeapon(mode: GameMode): Weapon {
  const remembered = rememberedWeapon();
  return remembered && weaponsOf(mode).includes(remembered) ? remembered : mode === FPS_MODE ? DEFAULT_GUN : DEFAULT_WEAPON;
}

export function rememberWeapon(weapon: Weapon): void {
  picked = weapon;
  try {
    window.localStorage.setItem(STORAGE_KEY, weapon);
  } catch {
    // It counts until the page is closed.
  }
}

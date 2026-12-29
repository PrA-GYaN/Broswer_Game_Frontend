import type { GameMode, Weapon } from "@arena/game-client/access";
import { WEAPON_TEXTS, weaponsOf } from "../../lib/weapons";
import styles from "./play.module.css";

/** One weapon for the whole match, each with what it is good and bad at (F7-T01). */
export function WeaponPicker({ mode, value, onPick }: { mode: GameMode; value: Weapon; onPick: (weapon: Weapon) => void }) {
  return (
    <fieldset className={styles.weapons}>
      <legend>Your weapon</legend>
      {weaponsOf(mode).map((weapon) => {
        const { name, strength, weakness } = WEAPON_TEXTS[weapon];
        return (
          <label key={weapon} className={styles.weapon}>
            <input type="radio" name="weapon" value={weapon} checked={weapon === value} aria-label={name} aria-describedby={`about-${weapon}`} onChange={() => onPick(weapon)} />
            <strong>{name}</strong>
            <span id={`about-${weapon}`}>
              <span className={styles.strength}>{strength}</span>
              <span className={styles.weakness}>{weakness}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

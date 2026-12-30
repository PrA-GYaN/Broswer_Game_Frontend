import { FPS_MODE, type GameMode, type Weapon } from "@arena/game-client/access";
import { weaponTexts, weaponsOf } from "../../lib/weapons";
import { DamageTable } from "./DamageTable";
import styles from "./play.module.css";

/** One weapon for the whole match, each with what it is good and bad at (F7-T01). */
export function WeaponPicker({ mode, value, onPick }: { mode: GameMode; value: Weapon; onPick: (weapon: Weapon) => void }) {
  return (
    <fieldset className={styles.choices}>
      <legend>Your weapon</legend>
      <div className={styles.weapons}>
        {weaponsOf(mode).map((weapon) => {
          const { name, strength, weakness } = weaponTexts(weapon, mode);
          return (
            <label key={weapon} className={styles.weapon}>
              <img src={`/art/${weapon}.webp`} alt="" width={960} height={400} />
              <input type="radio" name="weapon" value={weapon} checked={weapon === value} aria-label={name} aria-describedby={`about-${weapon}`} onChange={() => onPick(weapon)} />
              <strong>{name}</strong>
              <span id={`about-${weapon}`}>
                <span className={styles.strength}>{strength}</span>
                <span className={styles.weakness}>{weakness}</span>
              </span>
            </label>
          );
        })}
      </div>
      {mode === FPS_MODE && value !== "laser" && <DamageTable gun={value} name={weaponTexts(value, mode).name} />}
    </fieldset>
  );
}

import type { GameMode } from "@arena/game-client/access";
import { MODES, aboutMode, modeName } from "../../lib/modes";
import styles from "./play.module.css";

/** Which game to play (F9-T05). */
export function ModePicker({ value, onPick }: { value: GameMode; onPick: (mode: GameMode) => void }) {
  return (
    <fieldset className={styles.weapons}>
      <legend>Mode</legend>
      {MODES.map((mode) => (
        <label key={mode} className={styles.weapon}>
          <input type="radio" name="mode" value={mode} checked={mode === value} aria-label={modeName(mode)} aria-describedby={`about-${mode}`} onChange={() => onPick(mode)} />
          <strong>{modeName(mode)}</strong>
          <span id={`about-${mode}`} className={styles.note}>
            {aboutMode(mode)}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

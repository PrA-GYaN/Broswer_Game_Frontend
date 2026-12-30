import { FPS_MODE, type GameMode } from "@arena/game-client/access";
import { MODES, aboutMode, modeName } from "../../lib/modes";
import styles from "./play.module.css";

/** Which game to play (F9-T05). */
export function ModePicker({ value, onPick }: { value: GameMode; onPick: (mode: GameMode) => void }) {
  return (
    <fieldset className={styles.choices}>
      <legend>Mode</legend>
      <div className={styles.modes}>
        {MODES.map((mode) => (
          <label key={mode} className={styles.mode}>
            <img src={`/art/${mode === FPS_MODE ? "mode-3d" : "mode-classic"}.webp`} alt="" width={1120} height={630} />
            <input type="radio" name="mode" value={mode} checked={mode === value} aria-label={modeName(mode)} aria-describedby={`about-${mode}`} onChange={() => onPick(mode)} />
            <strong>{modeName(mode)}</strong>
            <span id={`about-${mode}`}>{aboutMode(mode)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

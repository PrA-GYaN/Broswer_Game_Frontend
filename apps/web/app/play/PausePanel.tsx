import type { Game3d } from "@arena/game-client/fps";
import { useState } from "react";
import { MAX_SENSITIVITY, MIN_SENSITIVITY, rememberSensitivity, rememberedSensitivity } from "../../lib/sensitivity";
import styles from "./play.module.css";

/** Shown in the 3D mode while the mouse belongs to the page. The match goes on meanwhile (F8-T04). */
export function PausePanel({ game }: { game: Game3d }) {
  const [sensitivity, setSensitivity] = useState(rememberedSensitivity);
  return (
    <div className={styles.overlay}>
      <section className={styles.panel} aria-label="Controls">
        <button type="button" className="button" onClick={() => game.takeControl()}>
          Take control
        </button>
        <p className={styles.note}>The mouse looks around and fires. WASD moves, Space jumps and R reloads. Esc brings you back here.</p>
        <label className={styles.sensitivity}>
          Mouse sensitivity
          <input
            type="range"
            min={MIN_SENSITIVITY}
            max={MAX_SENSITIVITY}
            step={0.1}
            value={sensitivity}
            onChange={({ target: { valueAsNumber: value } }) => {
              setSensitivity(value);
              rememberSensitivity(value);
              game.sensitivity = value;
            }}
          />
          <output>{sensitivity.toFixed(1)}</output>
        </label>
      </section>
    </div>
  );
}

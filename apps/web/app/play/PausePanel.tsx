import { FPS_MODE, type GameMode } from "@arena/game-client/access";
import type { Game3d } from "@arena/game-client/fps";
import { useState } from "react";
import { Keys } from "../../components/Keys";
import { MAX_SENSITIVITY, MIN_SENSITIVITY, rememberSensitivity, rememberedSensitivity } from "../../lib/sensitivity";
import styles from "./play.module.css";

interface Props {
  mode: GameMode;
  /** Only in the 3D mode, where the menu is shown while the mouse belongs to the page (F8-T04). */
  game: Game3d | undefined;
  onResume: () => void;
  onLeave: () => void;
}

/** The menu during a match, which goes on meanwhile. At the side, so that the match can still be seen. */
export function PausePanel({ mode, game, onResume, onLeave }: Props) {
  return (
    <section className={styles.menu} aria-label="Menu">
      <h1>Menu</h1>
      <p className={styles.note}>The match goes on while this is open.</p>
      <button type="button" className="button large" onClick={onResume}>
        {game ? "Take control" : "Back to the match"}
      </button>
      {game && <Sensitivity game={game} />}
      <h2>Controls</h2>
      <Keys mode={mode} />
      {mode === FPS_MODE && <p className={styles.note}>Stand still to shoot straight.</p>}
      <button type="button" className="button outline" onClick={onLeave}>
        Leave the match
      </button>
    </section>
  );
}

function Sensitivity({ game }: { game: Game3d }) {
  const [sensitivity, setSensitivity] = useState(rememberedSensitivity);
  return (
    <label className={styles.sensitivity}>
      Mouse sensitivity
      <output>{sensitivity.toFixed(1)}</output>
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
    </label>
  );
}

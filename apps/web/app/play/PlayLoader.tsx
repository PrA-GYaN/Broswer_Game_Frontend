"use client";

import dynamic from "next/dynamic";
import styles from "./play.module.css";

/** The game client needs a browser, so it is never part of the server's HTML (F0-T03). */
const GameScreen = dynamic(() => import("./GameScreen").then((module) => module.GameScreen), {
  ssr: false,
  loading: () => (
    <main className={styles.screen}>
      <div className={styles.overlay}>
        <div className={styles.panel} role="status">
          <h1>Connecting…</h1>
        </div>
      </div>
    </main>
  ),
});

export function PlayLoader() {
  return <GameScreen />;
}

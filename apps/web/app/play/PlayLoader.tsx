"use client";

import dynamic from "next/dynamic";
import styles from "./play.module.css";

/** The game client needs a browser, so it is never part of the server's HTML (F0-T03). */
const PlayScreen = dynamic(() => import("./PlayScreen").then((module) => module.PlayScreen), {
  ssr: false,
  loading: () => (
    <main className={styles.screen}>
      <div className={styles.waiting} role="status">
        <h1>Loading…</h1>
        <div className="busyLine" />
      </div>
    </main>
  ),
});

export function PlayLoader() {
  return <PlayScreen />;
}

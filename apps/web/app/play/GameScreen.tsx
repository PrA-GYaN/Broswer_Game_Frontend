"use client";

import { Game, type GameView } from "@arena/game-client";
import { useEffect, useRef, useState } from "react";
import { DebugOverlay } from "./DebugOverlay";
import { Hud } from "./Hud";
import { StatusPanel } from "./StatusPanel";
import styles from "./play.module.css";

const SERVER_URL = process.env.NEXT_PUBLIC_GAME_SERVER_URL || "ws://localhost:2567";
const CONNECTING: GameView = { status: { kind: "connecting" }, match: undefined, debug: undefined };

/** One game after another: each `round` joins a new room. */
export function GameScreen() {
  const host = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  const [view, setView] = useState(CONNECTING);
  const [debug, setDebug] = useState(() => new URLSearchParams(window.location.search).get("debug") === "1");

  useEffect(() => {
    const game = new Game({ host: host.current!, serverUrl: SERVER_URL, search: window.location.search });
    game.subscribe(() => setView(game.getView()));
    return () => {
      game.dispose();
      setView(CONNECTING);
    };
  }, [round]);

  // The game leaves its room when the page is hidden. If the back button restores the page, join again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setRound((n) => n + 1);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "Backquote") setDebug((shown) => !shown);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className={styles.screen} data-status={view.status.kind} data-phase={view.match?.phase}>
      <div ref={host} className={styles.canvas} />
      {view.match && <Hud match={view.match} />}
      <StatusPanel view={view} onPlayAgain={() => setRound((n) => n + 1)} />
      {debug && view.debug && <DebugOverlay debug={view.debug} />}
    </main>
  );
}

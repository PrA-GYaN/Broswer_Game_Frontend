"use client";

import { Game, type GameView, type JoinTarget } from "@arena/game-client";
import { useEffect, useRef, useState } from "react";
import { GAME_SERVER_URL, access } from "../../lib/player-access";
import { chosenWeapon } from "../../lib/weapons";
import { DebugOverlay } from "./DebugOverlay";
import { Hud } from "./Hud";
import { StatusPanel } from "./StatusPanel";
import styles from "./play.module.css";

const CONNECTING: GameView = { status: { kind: "connecting" }, match: undefined, debug: undefined };

/** One game after another: each `round` joins a new room. A private room has only one match, and then `onLeave` is called. */
export function GameScreen({ target, onLeave }: { target: JoinTarget; onLeave: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  const [view, setView] = useState(CONNECTING);
  const [game, setGame] = useState<Game>();
  const [debug, setDebug] = useState(() => new URLSearchParams(window.location.search).get("debug") === "1");

  useEffect(() => {
    const game = new Game({ host: host.current!, serverUrl: GAME_SERVER_URL, access, target, weapon: chosenWeapon(), search: window.location.search });
    setGame(game);
    game.subscribe(() => setView(game.getView()));
    return () => {
      game.dispose();
      setView(CONNECTING);
    };
  }, [round, target]);

  const retry = () => setRound((n) => n + 1);
  const isPublic = target.kind === "public";

  // The game leaves its room when the page is hidden. If the back button restores the page, join again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      if (isPublic) setRound((n) => n + 1);
      else onLeave();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [isPublic, onLeave]);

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
      <StatusPanel view={view} onRetry={retry} onPlayAgain={isPublic ? retry : undefined} onLeave={onLeave} />
      {game && <SoundButton key={round} sounds={game.sounds} />}
      {debug && view.debug && <DebugOverlay debug={view.debug} />}
    </main>
  );
}

function SoundButton({ sounds }: { sounds: Game["sounds"] }) {
  const [muted, setMuted] = useState(sounds.muted);
  return (
    <button
      type="button"
      className={styles.sound}
      aria-pressed={!muted}
      onClick={(event) => {
        sounds.setMuted(!muted);
        setMuted(!muted);
        // Otherwise the next Space would press it again instead of dashing.
        event.currentTarget.blur();
      }}
    >
      {muted ? "Sound off" : "Sound on"}
    </button>
  );
}

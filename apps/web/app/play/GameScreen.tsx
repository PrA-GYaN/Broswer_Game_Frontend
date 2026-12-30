"use client";

import type { Game, GameView } from "@arena/game-client";
import { CORE_MODE, DEFAULT_MODE, FPS_MODE, refusalOfJoin } from "@arena/game-client/access";
import type { Game3d } from "@arena/game-client/fps";
import { useEffect, useRef, useState } from "react";
import { GAME_SERVER_URL, access } from "../../lib/player-access";
import { rememberedSensitivity } from "../../lib/sensitivity";
import { chosenWeapon } from "../../lib/weapons";
import { DebugOverlay } from "./DebugOverlay";
import { Hud } from "./Hud";
import { PausePanel } from "./PausePanel";
import type { Choice } from "./PlayScreen";
import { StatusPanel } from "./StatusPanel";
import styles from "./play.module.css";

const CONNECTING: GameView = { status: { kind: "connecting" }, match: undefined, debug: undefined };

/** Each mode is a download of its own: Classic comes without Three.js, and the 3D mode without PixiJS (R3D-01). */
async function startGame({ target, mode }: Choice, host: HTMLElement, isWanted: () => boolean): Promise<Game | Game3d | undefined> {
  const played = mode ?? (target.kind === "code" ? (await access.findRoom(target.code)).mode : DEFAULT_MODE);
  const options = { host, serverUrl: GAME_SERVER_URL, access, target, weapon: chosenWeapon(played), search: window.location.search };
  if (played === FPS_MODE) {
    const { Game3d } = await import("@arena/game-client/fps");
    return isWanted() ? new Game3d({ ...options, sensitivity: rememberedSensitivity() }) : undefined;
  }
  const { Game } = await import("@arena/game-client");
  return isWanted() ? new Game(options) : undefined;
}

/** One game after another: each `round` joins a new room. A private room has only one match, and then `onLeave` is called. */
export function GameScreen({ choice, onLeave }: { choice: Choice; onLeave: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  const [view, setView] = useState(CONNECTING);
  const [game, setGame] = useState<Game | Game3d>();
  /** Of Classic, which needs no menu to let go of the mouse. */
  const [menuOpen, setMenuOpen] = useState(false);
  const [debug, setDebug] = useState(() => new URLSearchParams(window.location.search).get("debug") === "1");

  useEffect(() => {
    let wanted = true;
    let started: Game | Game3d | undefined;
    startGame(choice, host.current!, () => wanted).then(
      (game) => {
        if (!game) return;
        started = game;
        setGame(game);
        game.subscribe(() => setView(game.getView()));
      },
      // An unknown room code, no answer, or a page of an older version whose files are gone.
      (error: unknown) => wanted && setView({ ...CONNECTING, status: { kind: "refused", refusal: refusalOfJoin(error) } }),
    );
    return () => {
      wanted = false;
      started?.dispose();
      setGame(undefined);
      setView(CONNECTING);
      setMenuOpen(false);
    };
  }, [round, choice]);

  const retry = () => setRound((n) => n + 1);
  const isPublic = choice.target.kind === "public";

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
      if (event.code === "Escape") setMenuOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const game3d = game && "takeControl" in game ? game : undefined;
  const inMatch = game !== undefined && view.status.kind === "connected" && view.match !== undefined && view.match.phase !== "ended";
  const showsMenu = inMatch && (game3d ? !view.aim?.locked : menuOpen);
  return (
    <main className={styles.screen} data-status={view.status.kind} data-phase={view.match?.phase} data-locked={view.aim?.locked}>
      <div ref={host} className={styles.canvas} />
      {view.match && <Hud match={view.match} aim={view.aim} />}
      {showsMenu && <PausePanel mode={game3d ? FPS_MODE : CORE_MODE} game={game3d} onResume={() => (game3d ? game3d.takeControl() : setMenuOpen(false))} onLeave={onLeave} />}
      <StatusPanel view={view} onRetry={retry} onPlayAgain={isPublic ? retry : undefined} onLeave={onLeave} />
      <div className={styles.corner}>
        {game && <SoundButton key={round} sounds={game.sounds} />}
        {inMatch && !game3d && (
          <button
            type="button"
            className={styles.small}
            aria-expanded={menuOpen}
            onClick={(event) => {
              setMenuOpen(!menuOpen);
              event.currentTarget.blur();
            }}
          >
            Menu <kbd>Esc</kbd>
          </button>
        )}
      </div>
      {debug && view.debug && <DebugOverlay debug={view.debug} />}
    </main>
  );
}

function SoundButton({ sounds }: { sounds: Game["sounds"] }) {
  const [muted, setMuted] = useState(sounds.muted);
  return (
    <button
      type="button"
      className={styles.small}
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

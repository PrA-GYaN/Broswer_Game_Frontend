import type { GameStatus, GameView } from "@arena/game-client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { ScoreTable } from "./Hud";
import styles from "./play.module.css";

const LOST: Record<Extract<GameStatus, { kind: "lost" }>["reason"], [title: string, text: string]> = {
  "slot-lost": ["You lost your place", "You were disconnected for more than 20 seconds, so your place in the match is gone."],
  kicked: ["You were removed from the match", "The server didn’t accept what this page sent. Reload the page if it happens again."],
  "server-restart": ["The server is restarting", "Your match ended early because the game server is being updated. You can join a new one in a moment."],
  disconnected: ["You were disconnected", "The connection to the match was closed."],
};

/** Everything that takes the player's attention away from the arena: connection problems and results (F1-T06, F4-T06, F4-T07). */
export function StatusPanel({ view: { status, match }, onPlayAgain }: { view: GameView; onPlayAgain: () => void }) {
  const playAgain = (
    <button className="button" onClick={onPlayAgain}>
      Play again
    </button>
  );
  switch (status.kind) {
    case "connecting":
      return <Connecting />;
    case "failed":
      return (
        <Panel title="Couldn’t connect" text="The game server didn’t answer. Check your connection and try again.">
          <button className="button" onClick={onPlayAgain}>
            Retry
          </button>
        </Panel>
      );
    case "outdated":
      return (
        <Panel title="A new version is available" text="This page is older than the game server. Refresh it to play.">
          <button className="button" onClick={() => window.location.reload()}>
            Refresh
          </button>
        </Panel>
      );
    case "reconnecting":
      return <Panel title="Connection lost" text={`Reconnecting… Your place is held for ${status.secondsLeft} s.`} />;
    case "lost":
      return (
        <Panel title={LOST[status.reason][0]} text={LOST[status.reason][1]}>
          {playAgain}
        </Panel>
      );
    case "connected":
    case "finished": {
      if (match?.phase !== "ended") return null;
      const own = match.scores.find(({ isSelf }) => isSelf);
      return (
        <Panel
          title={own?.placement === 1 ? "You won!" : own ? `You placed ${own.placement} of ${match.scores.length}` : "Match over"}
          text={status.kind === "connected" ? `The room closes in ${match.secondsLeft} s.` : "The room has closed."}
        >
          <ScoreTable rows={match.scores} final />
          {playAgain}
        </Panel>
      );
    }
  }
}

function Connecting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return <Panel title="Connecting…" text={slow ? "The game server may be waking up. That can take up to a minute." : undefined} />;
}

function Panel({ title, text, children }: { title: string; text?: string | undefined; children?: ReactNode }) {
  return (
    <div className={styles.overlay}>
      <section className={styles.panel} role="status">
        <h1>{title}</h1>
        {text && <p>{text}</p>}
        {children}
        {children && (
          <p>
            <Link href="/">Home</Link>
          </p>
        )}
      </section>
    </div>
  );
}

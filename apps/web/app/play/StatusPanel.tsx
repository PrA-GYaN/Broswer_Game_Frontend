import type { GameStatus, GameView } from "@arena/game-client";
import Link from "next/link";
import type { ReactNode } from "react";
import { ScoreTable } from "./Hud";
import { refusalText } from "./refusals";
import { WAKING_UP, useSlow } from "../../lib/useSlow";
import styles from "./play.module.css";

const LOST: Record<Extract<GameStatus, { kind: "lost" }>["reason"], [title: string, text: string]> = {
  "slot-lost": ["You lost your place", "You were disconnected for more than 20 seconds, so your place in the match is gone."],
  kicked: ["You were removed from the match", "The server didn’t accept what this page sent. Reload the page if it happens again."],
  "server-restart": ["The server is restarting", "Your match ended early because the game server is being updated. You can join a new one in a moment."],
  disconnected: ["You were disconnected", "The connection to the match was closed."],
};

interface Props {
  view: GameView;
  /** The same once more. */
  onRetry: () => void;
  /** Undefined for a private room: its code only works for one match. */
  onPlayAgain: (() => void) | undefined;
  onLeave: () => void;
}

/** Everything that takes the player's attention away from the arena: connection problems, refusals and results (F1-T06, F4-T06, F4-T07, F5-T08). */
export function StatusPanel({ view: { status, match }, onRetry, onPlayAgain, onLeave }: Props) {
  const lobby = (
    <button className="button" onClick={onLeave}>
      Back to the lobby
    </button>
  );
  const playAgain = onPlayAgain ? (
    <button className="button" onClick={onPlayAgain}>
      Play again
    </button>
  ) : (
    lobby
  );
  switch (status.kind) {
    case "connecting":
      return <Waiting title="Connecting…" />;
    case "refused": {
      const { title, text, remedy } = refusalText(status.refusal);
      return (
        <Panel title={title} text={text}>
          {remedy === "retry" && (
            <button className="button" onClick={onRetry}>
              Try again
            </button>
          )}
          {remedy === "refresh" && (
            <button className="button" onClick={() => window.location.reload()}>
              Refresh
            </button>
          )}
          {remedy === "lobby" && lobby}
        </Panel>
      );
    }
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
      // In the room, but nothing has been drawn yet.
      if (!match) return <Waiting title="Preparing the arena…" />;
      if (match.phase !== "ended") return null;
      const own = match.scores.find(({ isSelf }) => isSelf);
      return (
        <Panel
          won={own?.placement === 1}
          title={own?.placement === 1 ? "You won!" : own ? `You placed ${own.placement} of ${match.scores.length}` : "Match over"}
          text={status.kind === "connected" ? `The room closes in ${match.secondsLeft} s.` : "The room has closed."}
        >
          <div className="scroll">
            <ScoreTable rows={match.scores} final />
          </div>
          <div className="buttons">
            {playAgain}
            {onPlayAgain && (
              <button className="button outline" onClick={onLeave}>
                Change weapon
              </button>
            )}
          </div>
          <Link href={`/match/${match.matchId}`}>Match summary</Link>
        </Panel>
      );
    }
  }
}

function Waiting({ title }: { title: string }) {
  const slow = useSlow();
  return (
    <div className={styles.waiting} role="status">
      <h1>{title}</h1>
      <div className="busyLine" />
      {slow && <p>{title === "Connecting…" ? WAKING_UP : "This takes a little longer the first time."}</p>}
    </div>
  );
}

function Panel({ title, text, won, children }: { title: string; text?: string | undefined; won?: boolean; children?: ReactNode }) {
  return (
    <div className={styles.overlay}>
      <section className={styles.panel} role="status" data-won={won}>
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

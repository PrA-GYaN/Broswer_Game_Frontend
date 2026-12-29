import type { DebugView } from "@arena/game-client";
import styles from "./play.module.css";

const ms = (value: number | undefined, digits = 0) => (value === undefined ? "–" : `${value.toFixed(digits)} ms`);

/** The numbers of SRS §7.7 (F3-T05). Opened with the key below Esc, or ?debug=1. */
export function DebugOverlay({ debug }: { debug: DebugView }) {
  const rows: Array<[name: string, id: string, value: string]> = [
    ["RTT", "rtt", ms(debug.rttMs)],
    ["Server tick", "server-tick", String(debug.serverTick)],
    ["Server tick time (observed)", "tick-time", ms(debug.serverTickMs, 1)],
    ["Pending inputs", "pending", String(debug.pendingInputs)],
    ["Correction, last / max 5 s", "correction", `${debug.correction.toFixed(1)} / ${debug.maxCorrection.toFixed(1)}`],
    ["Interpolation delay", "interp", ms(debug.interpDelayMs)],
    ["Buffer depth", "buffer", ms(debug.bufferMs)],
    ["Underruns", "underruns", String(debug.underruns)],
    ["Rewind of last shot (est.)", "rewind", ms(debug.rewindMs)],
    ["Messages in / out per s", "messages", `${debug.messagesIn} / ${debug.messagesOut}`],
  ];
  return (
    <dl className={styles.debug} data-testid="debug">
      {rows.map(([name, id, value]) => (
        <div key={id}>
          <dt>{name}</dt>
          <dd data-testid={`debug-${id}`}>{value}</dd>
        </div>
      ))}
      {debug.positions.map(({ id, name, isSelf, x, y, z }) => (
        <div key={id}>
          <dt>{name}</dt>
          <dd data-testid={isSelf ? "position-self" : "position-other"}>{[x, y, ...(z === undefined ? [] : [z])].map((n) => n.toFixed(1)).join(", ")}</dd>
        </div>
      ))}
    </dl>
  );
}

import type { GameMode } from "@arena/game-client/access";
import { controlsOf } from "../lib/controls";

export function Keys({ mode }: { mode: GameMode }) {
  return (
    <dl className="keys">
      {controlsOf(mode).map(([keys, action]) => (
        <div key={action} style={{ display: "contents" }}>
          <dt>
            {keys.map((key) => (
              <kbd key={key}>{key}</kbd>
            ))}
          </dt>
          <dd>{action}</dd>
        </div>
      ))}
    </dl>
  );
}

import type { Refusal } from "@arena/game-client/access";
import { WAKING_UP, useSlow } from "../lib/useSlow";

export function Loading() {
  return <p role="status" className="loading">{useSlow() ? WAKING_UP : "Loading…"}</p>;
}

/** Why something couldn't be loaded, and what can help. */
export function LoadProblem({ refusal: { reason, message }, onRetry }: { refusal: Refusal; onRetry: () => void }) {
  if (reason === "outdated") {
    return (
      <div role="alert" className="note">
        <p>This page is older than the game server. Refresh it to see this.</p>
        <button className="button outline" onClick={() => window.location.reload()}>
          Refresh
        </button>
      </div>
    );
  }
  return (
    <div role="alert" className="note">
      {/* Only the server knows for how long there are too many requests. */}
      <p>{(reason === "rate_limited" && message) || "This couldn’t be loaded. The game server may be busy or out of reach."}</p>
      <button className="button outline" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

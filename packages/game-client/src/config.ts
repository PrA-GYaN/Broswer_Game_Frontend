/**
 * Settings of the game client, read from the page's URL so that anyone can try
 * another connection without a build (SRS §7.5, §7.7):
 *
 *   /play?rtt=150&jitter=30&stall=2   latency simulator
 *   /play?interp=200                  interpolation delay in ms, which then stays the same
 *   /play?debug=1                     debug overlay open from the start
 */

/** How far in the past other players are drawn. The server's INTERP_DELAY has the same default. */
export const DEFAULT_INTERP_DELAY_MS = 120;
/**
 * It grows up to this when the states come unevenly (InterpDelay). The server rewinds a shot by
 * the round trip, its INTERP_DELAY and 2 ticks (67 ms) at most, so much more than this would
 * make shots at runners miss.
 */
export const LONGEST_INTERP_DELAY_MS = 200;
const MAX_INTERP_DELAY_MS = 1000;
const MAX_SIMULATED_MS = 2000;

export interface LatencySettings {
  /** Extra round-trip time in ms, split evenly between the two directions. */
  readonly rttMs: number;
  /** Up to this many ms are added to or taken from each message's delay. */
  readonly jitterMs: number;
  /** Chance, in percent, that a message (and all those behind it) is held for one more RTT. */
  readonly stallPercent: number;
}

export interface ClientSettings {
  readonly latency: LatencySettings;
  /** What the page's address asks for, and else the default. */
  readonly interpDelayMs: number;
  /** Whether the address asks for it. The delay then never changes. */
  readonly interpDelayIsFixed: boolean;
  readonly debug: boolean;
}

export function parseSettings(search: string): ClientSettings {
  const params = new URLSearchParams(search);
  const number = (name: string, fallback: number, max: number): number => {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback;
  };
  return {
    latency: {
      rttMs: number("rtt", 0, MAX_SIMULATED_MS),
      jitterMs: number("jitter", 0, MAX_SIMULATED_MS),
      stallPercent: number("stall", 0, 100),
    },
    interpDelayMs: number("interp", DEFAULT_INTERP_DELAY_MS, MAX_INTERP_DELAY_MS),
    interpDelayIsFixed: Number.isFinite(Number.parseFloat(params.get("interp") ?? "")),
    debug: params.get("debug") === "1",
  };
}

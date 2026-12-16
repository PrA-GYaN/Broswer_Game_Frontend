/**
 * game-client: PixiJS renderer, input, prediction, interpolation, debug overlay,
 * latency simulator (SRS §6). Sprint 0 skeleton only.
 */
import { PROTOCOL_VERSION } from "@pragyan0000/arena-protocol";

/** Message-format version this client speaks, from the backend's protocol package. */
export const CLIENT_PROTOCOL_VERSION = PROTOCOL_VERSION;

/** Interpolation delay in ms (SRS §7.5). Configurable later. */
export const DEFAULT_INTERP_DELAY_MS = 120;

/**
 * game-client: PixiJS renderer, input, prediction, interpolation, debug overlay,
 * latency simulator (SRS §6). Sprint 0 skeleton only.
 */

/**
 * Message-format version this client speaks. Temporary copy of the backend's
 * `PROTOCOL_VERSION`: replace it with the published protocol package from npm
 * once the backend publishes it.
 */
export const CLIENT_PROTOCOL_VERSION = 0;

/** Interpolation delay in ms (SRS §7.5). Configurable later. */
export const DEFAULT_INTERP_DELAY_MS = 120;

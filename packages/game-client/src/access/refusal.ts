/** Why the server doesn't let the player in, from its HTTP API and from its rooms (F5-T08). */
import {
  ACCESS_UNAVAILABLE_CODE,
  ALREADY_IN_ROOM_CODE,
  BANNED_CODE,
  GAME_TOKEN_REJECTED_CODE,
  MATCH_STARTED_CODE,
  PROTOCOL_MISMATCH_CODE,
  ROOM_CODE_REJECTED_CODE,
  apiErrorSchema,
  type ApiErrorCode,
} from "@pragyan0000/arena-protocol";

/** One of the server's API_ERRORS, or something that only the client can tell. */
export type RefusalReason =
  | ApiErrorCode
  /** This page is older than the server: only a refresh helps. */
  | "outdated"
  /** This player is in the room already, in another tab. The API has no name for it. */
  | "already_in_room"
  /** The browser can't draw the 3D mode. */
  | "no_webgl"
  /** No answer at all. */
  | "unreachable";

export interface Refusal {
  readonly reason: RefusalReason;
  /** The server's explanation, written for players. */
  readonly message?: string | undefined;
}

export class RefusedError extends Error {
  override readonly name = "RefusedError";
  constructor(readonly refusal: Refusal) {
    super(refusal.message ?? refusal.reason);
  }
  get reason(): RefusalReason {
    return this.refusal.reason;
  }
}

/** HTTP 429, which the protocol has no name for. */
const TOO_MANY_REQUESTS = 429;
/** Colyseus: the room of joinById is gone, locked or full. The SDK has the code, but doesn't export it. */
const INVALID_ROOM_ID = 522;

const REASON_OF_CODE: Readonly<Record<number, RefusalReason>> = {
  [GAME_TOKEN_REJECTED_CODE]: "unauthorized",
  [BANNED_CODE]: "banned",
  [ROOM_CODE_REJECTED_CODE]: "code_unknown",
  [MATCH_STARTED_CODE]: "room_started",
  [ALREADY_IN_ROOM_CODE]: "already_in_room",
  [PROTOCOL_MISMATCH_CODE]: "outdated",
  [TOO_MANY_REQUESTS]: "rate_limited",
  [ACCESS_UNAVAILABLE_CODE]: "unavailable",
};

/** An answer of the HTTP API that isn't a success. Better Auth's errors have no `error`, so the status decides. */
export function refusalOfResponse(status: number, body: unknown): Refusal {
  const known = apiErrorSchema.safeParse(body);
  if (known.success) return { reason: known.data.error, message: known.data.message };
  return { reason: REASON_OF_CODE[status] ?? "unavailable" };
}

/** What the SDK throws when a join fails. */
export function refusalOfJoin(error: unknown): Refusal {
  if (error instanceof RefusedError) return error.refusal;
  const { code, message } = error as { code?: unknown; message?: string };
  if (typeof code !== "number") return { reason: "unreachable" };
  // Colyseus' own message has the room's id in it, which tells a player nothing.
  if (code === INVALID_ROOM_ID) return { reason: "room_closed" };
  const reason = REASON_OF_CODE[code];
  return reason ? { reason, message } : { reason: "unreachable" };
}

import type { Refusal, RefusalReason } from "@arena/game-client/access";

export interface RefusalText {
  readonly title: string;
  readonly text: string;
  /** What can help: the same again, going back to choose something else, a refresh, or nothing. */
  readonly remedy: "retry" | "lobby" | "refresh" | "none";
}

const TEXTS: Partial<Record<RefusalReason, RefusalText>> = {
  unreachable: { title: "Couldn’t connect", text: "The game server didn’t answer. Check your connection and try again.", remedy: "retry" },
  outdated: { title: "A new version is available", text: "This page is older than the game server. Refresh it to play.", remedy: "refresh" },
  unauthorized: { title: "Couldn’t sign you in", text: "The game server didn’t accept your session. Try again.", remedy: "retry" },
  banned: { title: "You can’t play", text: "This player is banned.", remedy: "none" },
  origin_not_allowed: { title: "You can’t play here", text: "The game server doesn’t accept players from this address.", remedy: "none" },
  rate_limited: { title: "Too many tries", text: "Wait a minute, then try again.", remedy: "retry" },
  unavailable: { title: "The server is busy", text: "It can’t check your session right now. Try again in a moment.", remedy: "retry" },
  code_invalid: { title: "That’s not a room code", text: "A room code has 6 letters and digits. Check it for typing mistakes.", remedy: "lobby" },
  code_unknown: { title: "Room not found", text: "There is no room with this code. Check it for typing mistakes, or ask for a new link.", remedy: "lobby" },
  code_expired: { title: "This link has expired", text: "A room code works for 2 hours. Ask for a new one.", remedy: "lobby" },
  room_full: { title: "This room is full", text: "It already has 8 players.", remedy: "lobby" },
  room_started: { title: "The match has started", text: "Nobody can join this room any more. Ask for a new link after the match.", remedy: "lobby" },
  no_webgl: { title: "Can’t draw in 3D", text: "This browser has no WebGL 2, or it is switched off. You can still play Classic.", remedy: "lobby" },
  already_in_room: { title: "You’re already playing", text: "You are in this match in another tab. Go back to it, or close it and try again.", remedy: "retry" },
  room_closed: { title: "This room is closed", text: "Its match is over, or nobody can join any more. Ask for a new link.", remedy: "lobby" },
};
const UNKNOWN: RefusalText = { title: "Couldn’t join", text: "The game server refused. Try again.", remedy: "retry" };

/** Reasons whose message has something that only the server knows: until when, or for how long. */
const SERVER_KNOWS_BETTER: ReadonlySet<RefusalReason> = new Set(["banned", "rate_limited"]);

export function refusalText({ reason, message }: Refusal): RefusalText {
  const known = TEXTS[reason] ?? UNKNOWN;
  return message && (SERVER_KNOWS_BETTER.has(reason) || known === UNKNOWN) ? { ...known, text: message } : known;
}

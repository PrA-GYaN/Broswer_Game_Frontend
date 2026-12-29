/** What a player reads when they aren't let in (F5-T08). */
import { API_ERRORS } from "@arena/game-client/access";
import { describe, expect, it } from "vitest";
import { refusalText } from "../app/play/refusals.js";

describe("refusalText", () => {
  it("shows the server's words for a ban and a rate limit: only it knows until when", () => {
    expect(refusalText({ reason: "banned", message: "This player is banned until 2027-01-01." })).toMatchObject({ text: "This player is banned until 2027-01-01.", remedy: "none" });
    expect(refusalText({ reason: "rate_limited", message: "Too many requests. Try again in 40 s." })).toMatchObject({ text: "Too many requests. Try again in 40 s.", remedy: "retry" });
  });
  it.each([
    ["outdated", "refresh"],
    ["unreachable", "retry"],
    ["unauthorized", "retry"],
    ["unavailable", "retry"],
    ["code_unknown", "lobby"],
    ["code_expired", "lobby"],
    ["room_full", "lobby"],
    ["room_started", "lobby"],
    ["room_closed", "lobby"],
    ["already_in_room", "retry"],
  ] as const)("offers what can help after %s: %s", (reason, remedy) => {
    expect(refusalText({ reason }).remedy).toBe(remedy);
  });
  it("has something to say about every error of the server", () => {
    for (const reason of API_ERRORS) expect(refusalText({ reason }).text).not.toBe("");
    expect(refusalText({ reason: "invalid_request", message: "This request has no body." }).text).toBe("This request has no body.");
  });
});

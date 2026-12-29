import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv, webDeployEnvSchema } from "../src/env.js";

describe("parseEnv", () => {
  it("accepts a valid deployed web env", () => {
    const env = parseEnv(webDeployEnvSchema, "web", {
      NEXT_PUBLIC_GAME_SERVER_URL: "wss://example.com",
    });
    expect(env.NEXT_PUBLIC_GAME_SERVER_URL).toBe("wss://example.com");
    expect(env.NEXT_PUBLIC_POSTHOG_KEY).toBeUndefined();
  });

  it("rejects an insecure game-server URL for deployed web builds (R85-03, SEC-01)", () => {
    expect(() =>
      parseEnv(webDeployEnvSchema, "web", { NEXT_PUBLIC_GAME_SERVER_URL: "ws://example.com" }),
    ).toThrow(/NEXT_PUBLIC_GAME_SERVER_URL/);
  });

  it("only knows the sign-in providers the game server has", () => {
    const parse = (providers: string) => parseEnv(webDeployEnvSchema, "web", { NEXT_PUBLIC_GAME_SERVER_URL: "wss://example.com", NEXT_PUBLIC_SIGN_IN_PROVIDERS: providers });
    expect(parse("google,github").NEXT_PUBLIC_SIGN_IN_PROVIDERS).toBe("google,github");
    expect(parse("").NEXT_PUBLIC_SIGN_IN_PROVIDERS).toBeUndefined();
    expect(() => parse("gogle")).toThrow(/NEXT_PUBLIC_SIGN_IN_PROVIDERS/);
  });

  it("names the missing variable (R85-01)", () => {
    try {
      parseEnv(webDeployEnvSchema, "web", {});
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      expect((err as Error).message).toContain("NEXT_PUBLIC_GAME_SERVER_URL");
    }
  });
});

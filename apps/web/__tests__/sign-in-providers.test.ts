import { describe, expect, it } from "vitest";
import { enabledProviders } from "../lib/sign-in-providers.js";

describe("enabledProviders", () => {
  it("offers nothing until a provider is set up", () => {
    expect(enabledProviders(undefined)).toEqual([]);
    expect(enabledProviders("")).toEqual([]);
  });
  it("offers the ones that are named", () => {
    expect(enabledProviders("github, google")).toEqual(["google", "github"]);
    expect(enabledProviders("github,myspace")).toEqual(["github"]);
  });
});

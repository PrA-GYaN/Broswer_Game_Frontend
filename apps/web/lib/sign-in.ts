/** Signing in with Google or GitHub from any page, and coming back to it (F5-T06, F6-T05). */
import type { Player, SignInProvider } from "@arena/game-client/access";
import { useEffect, useState } from "react";
import { access } from "./player-access";

/** Ours, and the ones that Better Auth adds after a failed sign-in. */
const RESULT_PARAMETERS = ["signin", "error", "error_description"];

function withoutResult(address: string): URL {
  const url = new URL(address);
  for (const name of RESULT_PARAMETERS) url.searchParams.delete(name);
  return url;
}

/** Leaves for the provider's website. */
export async function startSignIn(provider: SignInProvider): Promise<void> {
  const back = (result: string) => {
    const url = withoutResult(window.location.href);
    url.searchParams.set("signin", result);
    return `${url.pathname}${url.search}`;
  };
  window.location.assign(await access.signInUrl(provider, back("done"), back("failed")));
}

/** The sign-in this page was opened by, if any. Kept, because React runs effects twice in development. */
let returning: Promise<Player> | undefined;

function finishSignIn(): Promise<Player> | undefined {
  const { searchParams } = new URL(window.location.href);
  const result = searchParams.get("signin");
  if (!result) return returning;
  returning = result === "done" && !searchParams.has("error") ? access.completeSignIn() : Promise.reject(new Error("The sign-in was not completed."));
  window.history.replaceState(window.history.state, "", withoutResult(window.location.href));
  return returning;
}

export interface CurrentPlayer {
  /** Undefined until it is known. If the server can't be reached it stays so, and joining says what is wrong. */
  readonly player: Player | undefined;
  readonly setPlayer: (player: Player) => void;
  /** They have come back from a sign-in that didn't work. */
  readonly signInFailed: boolean;
}

/** The player. Makes a new visitor a guest, so that they don't wait for it later (F5-T03), and completes a sign-in. */
export function usePlayer(initial?: () => Player | undefined): CurrentPlayer {
  const [player, setPlayer] = useState<Player | undefined>(initial);
  const [signInFailed, setSignInFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    const show = (found: Player) => void (gone || setPlayer(found));
    const asBefore = () => access.player().then(show, () => undefined);
    const signIn = finishSignIn();
    if (!signIn) void asBefore();
    else
      signIn
        .then(show, () => {
          if (!gone) setSignInFailed(true);
          return asBefore();
        })
        .finally(() => (returning = undefined));
    return () => void (gone = true);
  }, []);
  return { player, setPlayer, signInFailed };
}

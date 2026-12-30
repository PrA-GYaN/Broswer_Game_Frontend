"use client";

import { refusalOfJoin, type GameMode, type LeaderboardPeriod, type SignInProvider } from "@arena/game-client/access";
import Link from "next/link";
import { useState } from "react";
import { LeaderboardTable } from "../../components/LeaderboardTable";
import { LoadProblem, Loading } from "../../components/LoadStatus";
import { CAN_SIGN_IN, SignInButtons } from "../../components/SignInButtons";
import { SiteFooter, SiteHeader } from "../../components/SiteHeader";
import { MODES, modeName } from "../../lib/modes";
import { readApi } from "../../lib/read-api";
import { startSignIn, usePlayer } from "../../lib/sign-in";
import { useLoad } from "../../lib/useLoad";

const PERIODS = { global: "All time", weekly: "This week" } as const satisfies Record<LeaderboardPeriod, string>;
const ABOUT = {
  global: "By rating. It changes with every match against at least one other player, not counting bots.",
  weekly: "By the points from all matches since Monday, 00:00 UTC.",
} as const satisfies Record<LeaderboardPeriod, string>;

const addressOf = (mode: GameMode, period: LeaderboardPeriod, page = 1) => `/leaderboard?${new URLSearchParams({ mode, period, ...(page > 1 && { page: String(page) }) })}`;

/** The global and the weekly leaderboard of each mode, for accounts only (F6-T02). */
export function Leaderboard({ mode, period, page }: { mode: GameMode; period: LeaderboardPeriod; page: number }) {
  const { player, signInFailed } = usePlayer();
  const { result, retry } = useLoad(`${mode} ${period} ${page}`, () => readApi.leaderboard({ mode, period, page }));
  const board = result.status === "loaded" ? result.data : undefined;
  const pages = board ? Math.max(1, Math.ceil(board.total / board.limit)) : undefined;
  return (
    <>
      <SiteHeader />
      <main className="page">
        <h1>Leaderboard</h1>
        <div className="tabRow">
          <nav className="tabs" aria-label="Mode">
            {MODES.map((each) => (
              <Link key={each} href={addressOf(each, period)} aria-current={each === mode ? "page" : undefined}>
                {modeName(each)}
              </Link>
            ))}
          </nav>
          <nav className="tabs" aria-label="Period">
            {(Object.keys(PERIODS) as LeaderboardPeriod[]).map((each) => (
              <Link key={each} href={addressOf(mode, each)} aria-current={each === period ? "page" : undefined}>
                {PERIODS[each]}
              </Link>
            ))}
          </nav>
        </div>
        <p className="muted">{ABOUT[period]}</p>
  
        {player && !player.account && <GuestNote failed={signInFailed} />}
  
        {result.status === "loading" && <Loading />}
        {result.status === "failed" && <LoadProblem refusal={result.refusal} onRetry={retry} />}
        {board && (board.entries.length > 0 ? <LeaderboardTable board={board} own={player?.username} /> : <p className="lead">{board.total > 0 ? "There is nobody on this page." : "Nobody is on this leaderboard yet."}</p>)}
        {pages !== undefined && (pages > 1 || page > 1) && (
          <nav className="pages" aria-label="Pages">
            {page > 1 && <Link href={addressOf(mode, period, Math.min(page - 1, pages))}>Previous</Link>}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && <Link href={addressOf(mode, period, page + 1)}>Next</Link>}
          </nav>
        )}
      </main>
      <SiteFooter />
    </>
  );
}

/** Guests are not on the leaderboard (F6 AC2). */
function GuestNote({ failed }: { failed: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(failed ? "The sign-in was not completed. You can try again." : undefined);
  if (!CAN_SIGN_IN) return <p className="note">You’re playing as a guest, and guests don’t appear on the leaderboard.</p>;

  async function signIn(provider: SignInProvider) {
    setBusy(true);
    setProblem(undefined);
    try {
      await startSignIn(provider);
    } catch (error) {
      const { reason, message } = refusalOfJoin(error);
      setProblem((reason === "rate_limited" && message) || "The game server can’t sign you in right now. Try again in a moment.");
      setBusy(false);
    }
  }
  return (
    <section className="note" aria-label="Your place">
      <p>
        <strong>Sign in to appear on the leaderboard.</strong> You keep the matches and the rating you have as a guest.
      </p>
      <SignInButtons disabled={busy} onSignIn={(provider) => void signIn(provider)} />
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}

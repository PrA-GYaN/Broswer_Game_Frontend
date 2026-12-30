"use client";

import { useEffect, useState } from "react";
import { LeaderboardTable } from "../components/LeaderboardTable";
import { LoadProblem, Loading } from "../components/LoadStatus";
import { SiteHeader } from "../components/SiteHeader";
import { formatNumber } from "../lib/format";
import { MODES, modeName } from "../lib/modes";
import { readApi } from "../lib/read-api";
import { usePlayer } from "../lib/sign-in";
import { useLoad } from "../lib/useLoad";
import styles from "./home.module.css";

/** The server's own number is up to 10 s old. */
const REFRESH_MS = 30_000;

/** The links. The profile's comes once the player is known. */
export function HomeHeader() {
  usePlayer();
  return <SiteHeader />;
}

/** The top 10 of the mode offered first (F6-T01). */
export function TopPlayers() {
  const { player } = usePlayer();
  const { result, retry } = useLoad("top", () => readApi.leaderboard({ mode: MODES[0]!, period: "global", limit: 10 }));
  return (
    <section aria-labelledby="top">
        <h2 id="top">Top 10 in {modeName(MODES[0]!)}</h2>
        {result.status === "loading" && <Loading />}
        {result.status === "failed" && <LoadProblem refusal={result.refusal} onRetry={retry} />}
        {result.status === "loaded" && (result.data.entries.length > 0 ? <LeaderboardTable board={result.data} own={player?.username} /> : <p className="muted">Nobody is ranked yet.</p>)}
    </section>
  );
}

/** How many people are playing, without the bots. Empty while it isn't known: the page works without it. */
export function PlayersOnline() {
  const [humans, setHumans] = useState<number>();
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      // Nobody looks at a page in the background.
      if (!document.hidden) {
        const stats = await readApi.stats().catch(() => undefined);
        if (gone) return;
        setHumans(stats?.humans);
      }
      timer = setTimeout(() => void ask(), REFRESH_MS);
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <p className={styles.online} data-testid="online">
      {humans === undefined ? "" : humans === 0 ? "Nobody else is playing right now. Bots are always ready." : humans === 1 ? "1 player is in a match right now." : `${formatNumber(humans)} players are in matches right now.`}
    </p>
  );
}

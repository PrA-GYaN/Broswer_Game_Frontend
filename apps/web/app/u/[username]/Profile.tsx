"use client";

import { refusalOfJoin, type MatchHistoryResponse, type ProfileResponse, type Refusal } from "@arena/game-client/access";
import Link from "next/link";
import { useState } from "react";
import { LoadProblem, Loading } from "../../../components/LoadStatus";
import { SiteFooter, SiteHeader } from "../../../components/SiteHeader";
import { formatDate, formatNumber, formatRating, formatRatingChange } from "../../../lib/format";
import { MODES, modeName } from "../../../lib/modes";
import { readApi } from "../../../lib/read-api";
import { useLoad } from "../../../lib/useLoad";

type PlayedMatch = MatchHistoryResponse["matches"][number];

/** A player's rating, stats and matches (F6-T03). */
export function Profile({ username }: { username: string }) {
  const { result, retry } = useLoad(username, async () => {
    const [profile, history] = await Promise.all([readApi.profile(username), readApi.matches(username)]);
    return { profile, history };
  });
  if (result.status === "failed" && result.refusal.reason === "not_found") {
    return (
      <>
        <SiteHeader />
        <main className="page">
          <h1>Player not found</h1>
          <p className="lead">There is no player at this address. Guests don’t have a profile.</p>
        </main>
        <SiteFooter />
      </>
    );
  }
  return (
    <>
      <SiteHeader />
      <main className="page">
        {result.status === "loaded" ? (
          <div className="who">
            <span className="monogram" aria-hidden="true">
              {result.data.profile.name.charAt(0)}
            </span>
            <div>
              <h1>{result.data.profile.name}</h1>
              <p className="muted">@{result.data.profile.username}</p>
            </div>
          </div>
        ) : (
          <h1>Player profile</h1>
        )}
        {result.status === "loading" && <Loading />}
        {result.status === "failed" && <LoadProblem refusal={result.refusal} onRetry={retry} />}
        {result.status === "loaded" && (
          <>
            <Stats profile={result.data.profile} />
            <History username={username} first={result.data.history} />
          </>
        )}
      </main>
      <SiteFooter />
    </>
  );
}

function Stats({ profile: { ratings, stats } }: { profile: ProfileResponse }) {
  const ratingIn = (mode: string) => ratings.find((each) => each.mode === mode)?.rating;
  const facts: ReadonlyArray<readonly [name: string, value: string]> = [
    ...MODES.map((mode) => {
      const rating = ratingIn(mode);
      return [`Rating, ${modeName(mode)}`, rating === undefined ? "Not rated yet" : formatRating(rating)] as const;
    }),
    ["Matches", formatNumber(stats.matches)],
    ["Wins", formatNumber(stats.wins)],
    ["Avg. place", stats.averagePlacement === null ? "–" : stats.averagePlacement.toFixed(1)],
    ["Kills", formatNumber(stats.eliminations)],
    ["Deaths", formatNumber(stats.deaths)],
    ["Damage", formatNumber(stats.damageDealt)],
  ];
  return (
    <dl className="facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Newest first. Each further page starts after the last match shown, so none is missing or shown twice (F6 AC3). */
function History({ username, first }: { username: string; first: MatchHistoryResponse }) {
  const [matches, setMatches] = useState<readonly PlayedMatch[]>(first.matches);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>();

  async function more() {
    if (cursor === null || busy) return;
    setBusy(true);
    setRefusal(undefined);
    try {
      const next = await readApi.matches(username, cursor);
      setMatches((shown) => [...shown, ...next.matches]);
      setCursor(next.nextCursor);
    } catch (error) {
      setRefusal(refusalOfJoin(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="matches">
      <h2 id="matches">Matches</h2>
      {matches.length === 0 ? (
        <p className="muted">No matches yet.</p>
      ) : (
        <div className="scroll">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Played</th>
                <th scope="col">Mode</th>
                <th scope="col">Place</th>
                <th scope="col">Kills</th>
                <th scope="col">Damage</th>
                <th scope="col">Score</th>
                <th scope="col">Rating</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((match) => (
                <MatchRow key={match.matchId} match={match} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {refusal ? (
        <LoadProblem refusal={refusal} onRetry={() => void more()} />
      ) : (
        cursor !== null && (
          <p>
            <button className="button outline" disabled={busy} onClick={() => void more()}>
              {busy ? "Loading…" : "Show older matches"}
            </button>
          </p>
        )
      )}
    </section>
  );
}

function MatchRow({ match: { matchId, mode, endedAt, participants, you } }: { match: PlayedMatch }) {
  const own = participants.find(({ id }) => id === you);
  return (
    <tr>
      <th scope="row">
        <Link href={`/match/${matchId}`}>{formatDate(endedAt)}</Link>
      </th>
      <td>{modeName(mode)}</td>
      <td>
        {own?.placement} of {participants.length}
      </td>
      <td>{own?.eliminations}</td>
      <td>{own?.damageDealt}</td>
      <td>{own?.score}</td>
      <td>{own && own.ratingBefore !== null && own.ratingAfter !== null ? formatRatingChange(own.ratingBefore, own.ratingAfter) : "–"}</td>
    </tr>
  );
}

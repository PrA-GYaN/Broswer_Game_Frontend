"use client";

import type { MatchDetail } from "@arena/game-client/access";
import { mapName } from "@arena/game-client/guide";
import Link from "next/link";
import { LoadProblem, Loading } from "../../../components/LoadStatus";
import { SiteFooter, SiteHeader } from "../../../components/SiteHeader";
import { formatDate, formatDuration, formatRating, formatRatingChange } from "../../../lib/format";
import { modeName } from "../../../lib/modes";
import { readApi } from "../../../lib/read-api";
import { WEAPON_TEXTS } from "../../../lib/weapons";
import { useLoad } from "../../../lib/useLoad";

const ENDINGS: Record<MatchDetail["endReason"], string> = {
  elimination: "Last one standing",
  time: "Time ran out",
  abandoned: "All players left",
};

/** A finished match with everyone who took part (F6-T04). The server labels the bots, and calls guests "Guest". */
export function MatchSummary({ id }: { id: string }) {
  const { result, retry } = useLoad(id, () => readApi.match(id));
  return (
    <>
      <SiteHeader />
      <main className="page">
        <h1>Match summary</h1>
        {result.status === "loading" && <Loading />}
        {result.status === "failed" &&
          (result.refusal.reason === "not_found" ? (
            <>
              <p className="lead">There is no result for this match. If it has only just ended, it may take a moment.</p>
              <button className="button outline" onClick={retry}>
                Look again
              </button>
            </>
          ) : (
            <LoadProblem refusal={result.refusal} onRetry={retry} />
          ))}
        {result.status === "loaded" && <Result match={result.data} />}
      </main>
      <SiteFooter />
    </>
  );
}

function Result({ match: { mode, mapId, endReason, endedAt, durationMs, participants } }: { match: MatchDetail }) {
  return (
    <>
      <p className="lead">
        {[modeName(mode), mapName(mapId)].filter(Boolean).join(" · ")} · {formatDate(endedAt)} · {formatDuration(durationMs)} · {ENDINGS[endReason]}
      </p>
      <div className="scroll">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col" className="text">
                Player
              </th>
              <th scope="col">Weapon</th>
              <th scope="col">Kills</th>
              <th scope="col">Damage</th>
              <th scope="col">Score</th>
              <th scope="col">Rating</th>
            </tr>
          </thead>
          <tbody>
            {participants
              .toSorted((a, b) => a.placement - b.placement)
              .map(({ id, name, username, placement, weapon, eliminations, damageDealt, score, ratingBefore, ratingAfter }) => (
                <tr key={id}>
                  <td className="place" data-place={placement}>
                    <span>{placement}</span>
                  </td>
                  <th scope="row">{username ? <Link href={`/u/${username}`}>{name}</Link> : name}</th>
                  <td>{WEAPON_TEXTS[weapon].name}</td>
                  <td>{eliminations}</td>
                  <td>{damageDealt}</td>
                  <td>{score}</td>
                  <td>{ratingBefore !== null && ratingAfter !== null ? `${formatRating(ratingAfter)} (${formatRatingChange(ratingBefore, ratingAfter)})` : "–"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

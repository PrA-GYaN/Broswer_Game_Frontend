import type { LeaderboardResponse } from "@arena/game-client/access";
import Link from "next/link";
import { formatNumber, formatRating } from "../lib/format";

/** `own` is the player's username, if they have an account. */
export function LeaderboardTable({ board: { period, entries }, own }: { board: LeaderboardResponse; own: string | undefined }) {
  return (
    <table className="data">
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col" className="text">
            Player
          </th>
          <th scope="col">{period === "global" ? "Rating" : "Score"}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(({ rank, username, name, score }) => (
          <tr key={username} data-self={username === own}>
            <td className="place" data-place={rank}>
              <span>{rank}</span>
            </td>
            <th scope="row">
              <Link href={`/u/${username}`}>{name}</Link>
              {username === own && " (you)"}
            </th>
            <td>{period === "global" ? formatRating(score) : formatNumber(score)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

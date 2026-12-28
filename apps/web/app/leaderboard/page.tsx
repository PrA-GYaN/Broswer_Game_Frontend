import type { Metadata } from "next";
import { ComingSoon } from "../../components/ComingSoon";

export const metadata: Metadata = { title: "Leaderboard" };

export default function LeaderboardPage() {
  return <ComingSoon title="Leaderboard">Matches aren’t ranked yet. The leaderboard opens once player accounts do.</ComingSoon>;
}

import type { Metadata } from "next";
import { MODES } from "../../lib/modes";
import { Leaderboard } from "./Leaderboard";

export const metadata: Metadata = { title: "Leaderboard" };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `?mode=ffa&period=weekly&page=2`. Anything else is the first page of the global one, of the mode offered first. */
export default async function LeaderboardPage({ searchParams }: Props) {
  const { mode, period, page } = await searchParams;
  return <Leaderboard mode={MODES.find((each) => each === mode) ?? MODES[0]!} period={period === "weekly" ? "weekly" : "global"} page={typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1} />;
}

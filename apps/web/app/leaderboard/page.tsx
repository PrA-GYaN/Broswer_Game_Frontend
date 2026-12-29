import type { Metadata } from "next";
import { Leaderboard } from "./Leaderboard";

export const metadata: Metadata = { title: "Leaderboard" };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `?period=weekly&page=2`. Anything else is the first page of the global one. */
export default async function LeaderboardPage({ searchParams }: Props) {
  const { period, page } = await searchParams;
  return <Leaderboard period={period === "weekly" ? "weekly" : "global"} page={typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1} />;
}

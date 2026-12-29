import type { Metadata } from "next";
import { MatchSummary } from "./MatchSummary";

export const metadata: Metadata = { title: "Match summary" };

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MatchSummary id={id} />;
}

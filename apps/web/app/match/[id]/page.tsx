import type { Metadata } from "next";
import { ComingSoon } from "../../../components/ComingSoon";

export const metadata: Metadata = { title: "Match summary" };

export default function MatchPage() {
  return <ComingSoon title="Match summary">Match results aren’t stored yet, so there is nothing to show for this match.</ComingSoon>;
}

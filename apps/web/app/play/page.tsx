import type { Metadata } from "next";
import { PlayLoader } from "./PlayLoader";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return <PlayLoader />;
}

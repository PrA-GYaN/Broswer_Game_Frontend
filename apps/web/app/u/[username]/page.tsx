import type { Metadata } from "next";
import { Profile } from "./Profile";

export const metadata: Metadata = { title: "Player profile" };

export default async function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  return <Profile key={username} username={username} />;
}

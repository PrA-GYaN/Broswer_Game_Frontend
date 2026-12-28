import Link from "next/link";
import { GuestSession } from "../components/GuestSession";

export default function HomePage() {
  return (
    <main className="page">
      <GuestSession />
      <h1>Project Arena</h1>
      <p className="lead">A top-down laser arena for 2 to 8 players. Three minutes, a shrinking safe zone, last one standing.</p>
      <p>
        <Link className="button" href="/play">
          Play
        </Link>
      </p>
      <h2>Controls</h2>
      <dl className="controls">
        <dt>W A S D</dt>
        <dd>Move</dd>
        <dt>Mouse</dt>
        <dd>Aim, and click to fire</dd>
        <dt>Space</dt>
        <dd>Dash</dd>
        <dt>Shift</dt>
        <dd>Shield</dd>
      </dl>
      <nav>
        <Link href="/leaderboard">Leaderboard</Link>
      </nav>
    </main>
  );
}

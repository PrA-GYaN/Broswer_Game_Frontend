import Link from "next/link";
import { PlayersOnline, TopPlayers } from "./HomeLive";

export default function HomePage() {
  return (
    <main className="page">
      <h1>Project Arena</h1>
      <p className="lead">A top-down laser arena for 2 to 8 players. Three minutes, a shrinking safe zone, last one standing.</p>
      <p>
        <Link className="button" href="/play">
          Play
        </Link>
      </p>
      <PlayersOnline />
      <h2>Controls</h2>
      <dl className="controls">
        <dt>W A S D</dt>
        <dd>Move</dd>
        <dt>Mouse</dt>
        <dd>Aim, and click to fire</dd>
        <dt>Space</dt>
        <dd>Dash</dd>
        <dt>Shift</dt>
        <dd>Shield (laser only)</dd>
        <dt>R</dt>
        <dd>Reload (guns)</dd>
      </dl>
      <TopPlayers />
    </main>
  );
}

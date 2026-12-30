import { CORE_MODE, FPS_MODE } from "@arena/game-client/access";
import Link from "next/link";
import { Keys } from "../components/Keys";
import { SiteFooter } from "../components/SiteHeader";
import { WEAPON_TEXTS, weaponTexts, weaponsOf } from "../lib/weapons";
import { HomeHeader, PlayersOnline, TopPlayers } from "./HomeLive";
import styles from "./home.module.css";

const MODES = [
  { image: "mode-3d", name: "3D", text: "First person. Guns hit at once, and most of them hurt less from far away. Jump, take the ramps and shut doors behind you." },
  { image: "mode-classic", name: "Classic", text: "The whole arena from above. Dash out of trouble, and choose between four guns and a laser that comes with a shield." },
] as const;
const MAPS = [
  { image: "citadel", name: "Citadel", text: "A walled town with narrow streets, two sites and doors that anybody can close." },
  { image: "arena", name: "Arena", text: "An open concrete yard around a raised platform, with a ramp on either side." },
] as const;

export default function HomePage() {
  return (
    <>
      <main>
        <div className={styles.hero}>
          <img src="/art/hero.webp" alt="" fetchPriority="high" width={1920} height={1080} />
          <HomeHeader />
          <div className={styles.words}>
            <h1>Project Arena</h1>
            <p>A first-person arena shooter in your browser. Two to eight players, a safe zone that keeps shrinking, and three minutes to be the last one standing.</p>
            <Link className="button large" href="/play">
              Play now
            </Link>
            <PlayersOnline />
          </div>
        </div>

        <section className={styles.band}>
          <h2>Two ways to play</h2>
          <Pictures items={MODES} />
        </section>

        <section className={`${styles.band} ${styles.dark}`}>
          <h2>Pick your gun</h2>
          <ul className={styles.guns}>
            {weaponsOf(FPS_MODE).map((weapon) => (
              <li key={weapon}>
                <img src={`/art/${weapon}.webp`} alt="" loading="lazy" width={960} height={400} />
                <strong>{WEAPON_TEXTS[weapon].name}</strong>
                <span>{weaponTexts(weapon, FPS_MODE).strength}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.band}>
          <h2>Know the ground</h2>
          <Pictures items={MAPS} />
        </section>

        <section className={`${styles.band} ${styles.dark}`}>
          <h2>Controls</h2>
          <div className={styles.columns}>
            <div>
              <h3>3D</h3>
              <Keys mode={FPS_MODE} />
            </div>
            <div>
              <h3>Classic</h3>
              <Keys mode={CORE_MODE} />
            </div>
          </div>
        </section>

        <div className={styles.band}>
          <TopPlayers />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

function Pictures({ items }: { items: ReadonlyArray<{ readonly image: string; readonly name: string; readonly text: string }> }) {
  return (
    <div className={styles.pictures}>
      {items.map(({ image, name, text }) => (
        <article key={name}>
          <img src={`/art/${image}.webp`} alt={`${name}, as it looks in the game`} loading="lazy" width={1120} height={630} />
          <h3>{name}</h3>
          <p>{text}</p>
        </article>
      ))}
    </div>
  );
}

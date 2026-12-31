import type { AbilityView, AimView, HitView, AmmoView, MatchView, ScoreRow, SelfView } from "@arena/game-client";
import { WEAPON_TEXTS } from "../../lib/weapons";
import type { CSSProperties } from "react";
import { RoomInvite } from "./RoomInvite";
import styles from "./play.module.css";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** HP, cooldowns, time, zone and scores during a match (F4-T03, F4-T04, F4-T06). `aim` is for the 3D mode (F9-T04, F10-T06). */
export function Hud({ match, aim }: { match: MatchView; aim?: AimView | undefined }) {
  const { phase, self, zoneShrinksIn, scores } = match;
  const soon = phase === "waiting" || phase === "countdown";
  return (
    <div className={styles.hud}>
      {phase === "playing" && self?.alive && self.hp <= self.maxHp / 4 && <div className={styles.hurt} />}
      {self?.alive && aim?.scoped && <div className={styles.scope} data-testid="scope" />}
      {self?.alive && aim?.locked && !aim.scoped && <Crosshair spread={aim.spread} />}
      {aim?.hit && <HitMarker key={aim.hit.count} hit={aim.hit} />}
      {phase === "playing" && aim?.door && (
        <p className={styles.hint}>
          <kbd>E</kbd> {aim.door === "open" ? "Open the door" : "Close the door"}
        </p>
      )}
      {aim?.area && self?.alive && (
        <p className={styles.area} data-testid="area">
          {aim.area}
        </p>
      )}
      <div className={styles.top}>
        <PhaseBanner match={match} />
        {match.mapName && soon && <p className={styles.zone}>Map: {match.mapName}</p>}
        {match.roomCode && soon && <RoomInvite code={match.roomCode} />}
        {zoneShrinksIn !== undefined && <p className={styles.zone}>Zone shrinks in {zoneShrinksIn} s</p>}
        {self?.outsideZone && (
          <p className={styles.warning} role="alert">
            Get back inside the zone!
          </p>
        )}
        {phase === "playing" && self && !self.alive && <p className={styles.warning}>You’re out. Watch until the match ends.</p>}
      </div>
      {phase === "playing" && scores.length > 0 && (
        <aside className={styles.scores} aria-label="Scores">
          <ScoreTable rows={scores} />
        </aside>
      )}
      {phase === "playing" && self?.alive && <SelfPanel self={self} />}
    </div>
  );
}

/** Four strokes that open as far as the next shot can stray. */
function Crosshair({ spread }: { spread: number }) {
  return (
    <div className={styles.crosshair} style={{ "--gap": `${(100 * spread).toFixed(2)}vh` } as CSSProperties} data-testid="crosshair">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

/** After the server has confirmed a hit: the mark, in another colour for the head, and the damage (F10-T05). */
function HitMarker({ hit: { head, damage } }: { hit: HitView }) {
  return (
    <>
      <div className={styles.hitMarker} data-head={head} data-testid="hit-marker" />
      <span className={styles.hitDamage} data-head={head}>
        {damage}
      </span>
    </>
  );
}

function PhaseBanner({ match: { phase, secondsLeft, humans, needsPlayer, botsEnabled } }: { match: MatchView }) {
  switch (phase) {
    case "waiting":
      return (
        <>
          <p className={styles.phase}>{needsPlayer ? "Waiting for a player" : "Waiting for players"}</p>
          <p className={styles.zone}>
            {needsPlayer ? "The match starts once a second player has joined." : `${humans === 1 ? "Only you" : `${humans} players`} so far. ${botsEnabled ? "Bots fill the arena" : "The countdown starts"} in ${secondsLeft} s.`}
          </p>
        </>
      );
    case "filling":
      return <p className={styles.phase}>Filling the arena</p>;
    case "countdown":
      return (
        <>
          <p className={styles.phase}>Get ready</p>
          <p className={styles.countdown}>{secondsLeft}</p>
        </>
      );
    case "playing":
      return (
        <p className={styles.timer} aria-label="Time left">
          {clock(secondsLeft)}
        </p>
      );
    default:
      return null; // the results are shown instead
  }
}

function SelfPanel({ self }: { self: SelfView }) {
  return (
    <>
      <div className={styles.self}>
      <div className={styles.hp} role="meter" aria-label="Health" aria-valuemin={0} aria-valuemax={self.maxHp} aria-valuenow={self.hp}>
        <strong>{self.hp}</strong>
        <span>HP</span>
        <i>
          <b style={{ width: `${(100 * self.hp) / self.maxHp}%` }} data-low={self.hp <= self.maxHp / 4} />
        </i>
      </div>
      <div className={styles.abilities}>
        {!self.ammo && <Ability name="Fire" keyName="Click" ability={self.fire} />}
        {self.dash && <Ability name="Dash" keyName="Space" ability={self.dash} />}
        {self.shield && <Ability name="Shield" keyName="Shift" ability={self.shield} active={self.shielded} />}
      </div>
      </div>
      {self.ammo && <Ammo name={WEAPON_TEXTS[self.weapon].name} ammo={self.ammo} />}
    </>
  );
}

/** Shots left, or how far the reload is (F7-T04). */
function Ammo({ name, ammo: { left, magazine, reload } }: { name: string; ammo: AmmoView }) {
  return (
    <div className={styles.ammo} data-empty={left === 0} data-testid="ammo">
      {reload !== undefined && <div className={styles.reload} style={{ transform: `scaleX(${reload})` }} />}
      <span className={styles.gun}>{name}</span>
      {reload !== undefined ? (
        <strong className={styles.reloading}>Reloading…</strong>
      ) : (
        <strong>
          {left} <small>/ {magazine}</small>
        </strong>
      )}
      <span className={styles.gun} data-hidden={reload !== undefined || left === magazine}>
        <kbd>R</kbd> Reload
      </span>
    </div>
  );
}

function Ability({ name, keyName, ability, active = false }: { name: string; keyName: string; ability: AbilityView; active?: boolean }) {
  return (
    <div className={styles.ability} data-ready={ability.cooldown === 0} data-active={active}>
      <div className={styles.cooldown} style={{ transform: `scaleY(${ability.cooldown})` }} />
      <strong>{name}</strong>
      <span>{ability.secondsLeft >= 0.5 ? ability.secondsLeft.toFixed(1) : keyName}</span>
    </div>
  );
}

export function ScoreTable({ rows, final = false }: { rows: readonly ScoreRow[]; final?: boolean }) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          {final && <th scope="col">Place</th>}
          <th scope="col" className={styles.player}>
            Player
          </th>
          {final && <th scope="col">Weapon</th>}
          <th scope="col">Kills</th>
          {final && <th scope="col">Damage</th>}
          <th scope="col">Score</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-self={row.isSelf} data-out={!final && !row.inPlay}>
            {final && <td>{row.placement}</td>}
            <th scope="row" style={{ color: row.color }}>
              {row.name}
            </th>
            {final && <td>{row.weapon ? WEAPON_TEXTS[row.weapon].name : "–"}</td>}
            <td>{row.eliminations}</td>
            {final && <td>{row.damageDealt}</td>}
            <td>{row.score}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

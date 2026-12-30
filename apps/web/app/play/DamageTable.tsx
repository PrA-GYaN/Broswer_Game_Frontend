import type { Gun } from "@arena/game-client/access";
import { gunGuide } from "@arena/game-client/guide";
import styles from "./play.module.css";

/** What the picked gun of the 3D mode does, by distance and part of the body: the server's own numbers (F10-T07). */
export function DamageTable({ gun, name }: { gun: Gun; name: string }) {
  const { rows, pellets, hasScope } = gunGuide(gun);
  return (
    <div className={styles.damage}>
      <table className={styles.table}>
        <caption>
          {name}: damage{pellets > 1 ? ` of each of its ${pellets} pellets` : ""}, of 100 HP
        </caption>
        <thead>
          <tr>
            <th scope="col">Distance</th>
            <th scope="col">Head</th>
            <th scope="col">Body</th>
            <th scope="col">Legs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ from, to, head, body, legs }) => (
            <tr key={from}>
              <th scope="row">{to !== undefined ? `${from}–${to} m` : from === 0 ? "Any" : `Over ${from} m`}</th>
              <td>{head}</td>
              <td>{body}</td>
              <td>{legs}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {hasScope && <p className={styles.note}>Hold the right mouse button to look through its scope.</p>}
    </div>
  );
}

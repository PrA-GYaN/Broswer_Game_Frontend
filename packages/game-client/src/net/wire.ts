/** What differs between the modes on the connection: the rooms, and the shape of the state and the bullets. */
import {
  CORE_MODE,
  arenaStateSchema,
  bulletEndMsgSchema,
  bulletStartMsgSchema,
  type ArenaStateSnapshot,
  type BulletEnd,
  type BulletStart,
  type GameMode,
} from "@pragyan0000/arena-protocol";

interface Schema<T> {
  parse(value: unknown): T;
}

export interface Wire<State, Start, End> {
  readonly mode: GameMode;
  readonly state: Schema<State>;
  readonly bulletStarts: Schema<readonly Start[]>;
  readonly bulletEnds: Schema<readonly End[]>;
}

export const CLASSIC_WIRE: Wire<ArenaStateSnapshot, BulletStart, BulletEnd> = {
  mode: CORE_MODE,
  state: arenaStateSchema,
  bulletStarts: bulletStartMsgSchema,
  bulletEnds: bulletEndMsgSchema,
};

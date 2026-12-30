/** What differs between the modes on the connection: the rooms, the shape of the state, and what is sent besides it. */
import {
  BULLET_END_MESSAGE,
  BULLET_START_MESSAGE,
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

export interface Wire<State, Message> {
  readonly mode: GameMode;
  readonly state: Schema<State>;
  /** The messages that only this mode has, by the name they come under. */
  readonly messages: Readonly<Record<string, (value: unknown) => Message>>;
}

/** The bullets fired, or those that ended, in one tick. */
export type BulletsMessage = { readonly started: readonly BulletStart[] } | { readonly ended: readonly BulletEnd[] };

export const CLASSIC_WIRE: Wire<ArenaStateSnapshot, BulletsMessage> = {
  mode: CORE_MODE,
  state: arenaStateSchema,
  messages: {
    [BULLET_START_MESSAGE]: (value) => ({ started: bulletStartMsgSchema.parse(value) }),
    [BULLET_END_MESSAGE]: (value) => ({ ended: bulletEndMsgSchema.parse(value) }),
  },
};

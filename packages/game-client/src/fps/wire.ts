import { FPS_MODE, SHOTS_MESSAGE, arena3dStateSchema, shots3dMsgSchema, type Arena3dStateSnapshot, type Shot3dMsg } from "@pragyan0000/arena-protocol";
import type { Wire } from "../net/wire.js";

/** The only message besides the state: the shots of one tick. */
export const FPS_WIRE: Wire<Arena3dStateSnapshot, readonly Shot3dMsg[]> = {
  mode: FPS_MODE,
  state: arena3dStateSchema,
  messages: { [SHOTS_MESSAGE]: (value) => shots3dMsgSchema.parse(value) },
};

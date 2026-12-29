import {
  FPS_MODE,
  arena3dStateSchema,
  bulletEnd3dMsgSchema,
  bulletStart3dMsgSchema,
  type Arena3dStateSnapshot,
  type BulletEnd3d,
  type BulletStart3d,
} from "@pragyan0000/arena-protocol";
import type { Wire } from "../net/wire.js";

export const FPS_WIRE: Wire<Arena3dStateSnapshot, BulletStart3d, BulletEnd3d> = {
  mode: FPS_MODE,
  state: arena3dStateSchema,
  bulletStarts: bulletStart3dMsgSchema,
  bulletEnds: bulletEnd3dMsgSchema,
};

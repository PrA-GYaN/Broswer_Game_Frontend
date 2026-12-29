import type { Player3dStateSnapshot } from "@pragyan0000/arena-protocol";
import { InterpolationBuffer, lerp, lerpAngle } from "../netcode/SnapshotBuffer.js";
import { lerp3 } from "./vectors.js";

/** The other players of the 3D mode, a moment in the past (F9-T01). */
export class SnapshotBuffer3d extends InterpolationBuffer<Player3dStateSnapshot> {
  protected override between(a: Player3dStateSnapshot, b: Player3dStateSnapshot, t: number): Player3dStateSnapshot {
    return { ...a, ...lerp3(a, b, t), yaw: lerpAngle(a.yaw, b.yaw, t), pitch: lerp(a.pitch, b.pitch, t) };
  }
  /** Along the ground only: a fall may end at any moment. */
  protected override onward(p: Player3dStateSnapshot, ticks: number): Player3dStateSnapshot {
    return { ...p, x: p.x + p.vx * ticks, z: p.z + p.vz * ticks };
  }
}

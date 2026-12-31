import { Group } from "three";

/** A group that costs nothing while it is hidden. Three.js would still work out where everything in it is, in every frame. */
export class HideableGroup extends Group {
  override updateMatrixWorld(force?: boolean): void {
    if (this.visible) super.updateMatrixWorld(force);
  }
}

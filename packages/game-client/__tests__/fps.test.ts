/** The 3D mode without a graphics card: looking, moving and the shapes of the map (Sprint F8). */
import { ARENA_3D, MAX_PITCH, type MapRamp } from "@pragyan0000/arena-game-core";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { moveAlong, turned } from "../src/fps/look.js";
import { mapGeometries, solidGeometry } from "../src/fps/mapGeometry.js";

describe("looking around", () => {
  it("turns right and up with the mouse, faster with a higher sensitivity", () => {
    const start = { yaw: 0, pitch: 0 };
    const look = turned(start, 100, -50, 1);
    expect(look.yaw).toBeGreaterThan(0);
    expect(look.pitch).toBeGreaterThan(0);
    expect(turned(start, 100, -50, 2).yaw).toBeCloseTo(2 * look.yaw);
  });

  it("goes round without an end, and stops just before straight up and down", () => {
    let look = { yaw: 3, pitch: 0 };
    for (let i = 0; i < 100; i++) {
      look = turned(look, 300, -300, 1);
      expect(Math.abs(look.yaw)).toBeLessThanOrEqual(Math.PI);
    }
    expect(look.pitch).toBe(MAX_PITCH);
    expect(turned(look, 0, 1e6, 1).pitch).toBe(-MAX_PITCH);
  });
});

describe("moving relative to the view", () => {
  it.each([
    { facing: "+x", yaw: 0, forward: { x: 1, z: 0 }, right: { x: 0, z: 1 } },
    { facing: "+z", yaw: Math.PI / 2, forward: { x: 0, z: 1 }, right: { x: -1, z: 0 } },
    { facing: "-x", yaw: Math.PI, forward: { x: -1, z: 0 }, right: { x: 0, z: -1 } },
  ])("facing $facing", ({ yaw, forward, right }) => {
    const ahead = moveAlong(yaw, 1, 0);
    const aside = moveAlong(yaw, 0, 1);
    expect(ahead.x).toBeCloseTo(forward.x);
    expect(ahead.z).toBeCloseTo(forward.z);
    expect(aside.x).toBeCloseTo(right.x);
    expect(aside.z).toBeCloseTo(right.z);
  });

  it("is no faster diagonally, and nothing without keys", () => {
    const { x, z } = moveAlong(0.7, 1, -1);
    expect(Math.hypot(x, z)).toBeCloseTo(1);
    expect(Math.hypot(...Object.values(moveAlong(0.7, 0, 0)))).toBe(0);
  });
});

describe("the drawn map", () => {
  it("has every solid in its place, with all faces turned outwards", () => {
    for (const solid of ARENA_3D.solids) {
      const geometry = solidGeometry(solid);
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.min).toMatchObject(solid.min);
      expect(geometry.boundingBox!.max).toMatchObject(solid.max);

      const position = geometry.getAttribute("position");
      const index = geometry.getIndex()!;
      const inside = new Vector3();
      for (let i = 0; i < position.count; i++) inside.add(new Vector3().fromBufferAttribute(position, i));
      inside.divideScalar(position.count);
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((corner) => new Vector3().fromBufferAttribute(position, index.getX(i + corner))) as [Vector3, Vector3, Vector3];
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        // On the low side of a ramp the box's face has no height left.
        if (normal.length() > 0) expect(normal.dot(a.clone().sub(inside))).toBeGreaterThan(0);
      }
    }
  });

  it.each(["+x", "-x", "+z", "-z"] as const)("a ramp that rises to %s is high on that side only", (rises) => {
    const ramp: MapRamp = { kind: "ramp", rises, min: { x: 100, y: 0, z: 200 }, max: { x: 300, y: 100, z: 500 } };
    const position = solidGeometry(ramp).getAttribute("position");
    const high = { "+x": ["x", 300], "-x": ["x", 100], "+z": ["z", 500], "-z": ["z", 200] } as const;
    const [axis, value] = high[rises];
    const tops = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i)).filter(({ y }) => y === 100);
    expect(tops.length).toBeGreaterThan(0);
    for (const top of tops) expect(top[axis]).toBe(value);
  });

  it("is one geometry for each kind, with nothing missing", () => {
    const geometries = mapGeometries(ARENA_3D);
    expect([...geometries.keys()].sort()).toEqual(["crate", "floor", "platform", "ramp", "wall"]);
    const vertices = [...geometries.values()].reduce((sum, geometry) => sum + geometry.getAttribute("position").count, 0);
    expect(vertices).toBe(ARENA_3D.solids.length * 24);
  });
});

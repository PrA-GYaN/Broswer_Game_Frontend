/** The 3D mode without a graphics card: looking, moving and the shapes of the map (Sprint F8). */
import { readFile } from "node:fs/promises";
import { HEAD_HEIGHT, HEAD_RADIUS, MAPS_3D, MAX_PITCH, damageAt, type MapRamp } from "@pragyan0000/arena-game-core";
import { DoubleSide, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { describe, expect, it } from "vitest";
import { moveAlong, turned } from "../src/fps/look.js";
import type { Operator } from "../src/fps/assets.js";
import { GUN_SHAPES } from "../src/fps/guns.js";
import { SURFACES, mapGeometries, solidGeometry } from "../src/fps/mapGeometry.js";
import { lookOf } from "../src/fps/mapLooks.js";
import { OperatorFigure } from "../src/fps/operator.js";
import { OUT_OF_REACH, PROUD } from "../src/fps/scenery.js";
import { opennessOf } from "../src/fps/surfaceMaterials.js";
import { MAPS, gunGuide, mapName } from "../src/guide/index.js";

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
  it.each(MAPS_3D)("$name has every solid in its place, with all faces turned outwards", ({ solids }) => {
    for (const solid of solids) {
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

  it.each(MAPS_3D)("$name takes one geometry for each surface, and all of it is in colour (F10 AC5)", (map) => {
    const geometries = mapGeometries(map, lookOf(map));
    expect(geometries.size).toBeLessThanOrEqual(SURFACES.length);
    const triangles = [...geometries.values()].reduce((sum, geometry) => sum + geometry.getIndex()!.count / 3, 0);
    expect(triangles).toBeLessThan(120_000);
    for (const geometry of geometries.values()) expect(geometry.getAttribute("color").count).toBe(geometry.getAttribute("position").count);
  });

  it.each(MAPS_3D)("$name shows nothing that a shot would go through, where players are", (map) => {
    const isInMap = ({ x, z }: Vector3) => x > 0 && z > 0 && x < map.width && z < map.depth;
    const corner = new Vector3();
    for (const geometry of mapGeometries(map, lookOf(map)).values()) {
      const position = geometry.getAttribute("position");
      for (let i = 0; i < position.count; i++) {
        corner.fromBufferAttribute(position, i);
        if (!isInMap(corner) || corner.y >= OUT_OF_REACH) continue;
        const { x, y, z } = corner;
        const isAtSolid = map.solids.some(({ min, max }) => x >= min.x - PROUD && x <= max.x + PROUD && z >= min.z - PROUD && z <= max.z + PROUD && y >= min.y - PROUD && y <= max.y + 1);
        if (!isAtSolid) throw new Error(`Something at ${corner.toArray().join(", ")} is no part of a solid`);
      }
    }
  });

  it.each(MAPS_3D)("the walls and boxes of $name reach as far as they stop a shot", (map) => {
    // A ray straight at the middle of each upright side has to meet something drawn, within a finger's breadth.
    const meshes = [...mapGeometries(map, lookOf(map)).values()].map((geometry) => new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide })));
    for (const { kind, min, max } of map.solids) {
      if (kind === "floor" || kind === "ramp") continue;
      const middle = new Vector3((min.x + max.x) / 2 + 3.3, Math.min((min.y + max.y) / 2, 90) + 2.7, (min.z + max.z) / 2 + 3.3);
      const from = middle.clone().setX(min.x - 15);
      const hit = new Raycaster(from, new Vector3(1, 0, 0), 0, 40).intersectObjects(meshes)[0];
      expect(hit, `${kind} at ${min.x}, ${min.z}`).toBeDefined();
      expect(Math.abs(hit!.point.x - min.x)).toBeLessThanOrEqual(PROUD);
    }
  });

  it("Citadel tells stone, wood and metal apart, and its two sites", () => {
    const citadel = MAPS_3D.find(({ id }) => id === "citadel-01")!;
    expect([...mapGeometries(citadel, lookOf(citadel)).keys()]).toEqual([...SURFACES]);
    const containers = citadel.solids.filter(({ material }) => material === "metal").map(lookOf(citadel).colorOf);
    expect(new Set(containers).size).toBe(2);
  });

  it("is darker in a corner than in the open", () => {
    const citadel = MAPS_3D.find(({ id }) => id === "citadel-01")!;
    const { cells, columns } = opennessOf(citadel);
    const at = (x: number, z: number) => cells[Math.floor(z / 10) * columns + Math.floor(x / 10)]!;
    expect(at(1500, 1000)).toBeGreaterThan(200);
    expect(at(5, 5)).toBeLessThan(at(1500, 1000) * 0.7);
  });
});

describe("the people", () => {
  const load = async (): Promise<Operator> => {
    const file = await readFile(new URL("../../../apps/web/public/3d/operator.glb", import.meta.url));
    const { scene, animations } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(file).buffer, "");
    return { scene, clips: animations };
  };
  const place = (figure: OperatorFigure, bone: string) => figure.root.worldToLocal(figure.root.getObjectByName(bone)!.getWorldPosition(new Vector3()));

  it("have their heads where shots hit them, however they move", async () => {
    const operator = await load();
    for (const [ahead, aside] of [[0, 0], [300, 0], [-300, 0], [0, 300], [0, -300], [210, 210]] as const) {
      const figure = new OperatorFigure(operator, 0xffffff);
      for (let frame = 0; frame < 90; frame++) {
        figure.move(ahead, aside, 0, frame % 2 === 0, 1 / 60);
        // From the neck to the top of the helmet.
        const [neck, top] = [place(figure, "Head"), place(figure, "Head_end")];
        expect(Math.hypot(neck.x, neck.z)).toBeLessThan(HEAD_RADIUS / 2);
        expect(Math.hypot(top.x, top.z)).toBeLessThan(HEAD_RADIUS);
        expect(top.y).toBeGreaterThan(HEAD_HEIGHT);
        expect(top.y).toBeLessThan(HEAD_HEIGHT + HEAD_RADIUS + 2);
      }
      figure.dispose();
    }
  });

  it.each(["pistol", "smg", "shotgun", "sniper"] as const)("hold the %s with both hands", async (weapon) => {
    const figure = new OperatorFigure(await load(), 0xffffff);
    const gun = new Group();
    const { long, support } = GUN_SHAPES[weapon];
    gun.position.set(long ? 10 : 21, 63, long ? 5 : 2.5);
    figure.move(0, 0, 0, long, 1 / 60);
    figure.hold(gun, weapon);
    expect(place(figure, "WristR").distanceTo(gun.position)).toBeLessThan(6);
    expect(place(figure, "WristL").distanceTo(gun.position.clone().add(new Vector3(support.x, support.y, support.z)))).toBeLessThan(8);
  });
});

describe("what players read about guns and maps", () => {
  it.each(["pistol", "smg", "shotgun", "sniper"] as const)("the numbers of the %s are the server's, right up to the ends of each row (F10 AC4)", (gun) => {
    const { rows } = gunGuide(gun);
    expect(rows[0]!.from).toBe(0);
    expect(rows.at(-1)!.to).toBeUndefined();
    rows.forEach(({ from, to, head, body, legs }, i) => {
      if (i > 0) expect(from).toBe(rows[i - 1]!.to);
      for (const metres of [from + 0.01, to ?? 1000]) {
        expect([head, body, legs]).toEqual((["head", "body", "legs"] as const).map((part) => damageAt(gun, metres * 50, part)));
      }
    });
  });

  it("knows every map by name, and none that doesn't exist", () => {
    expect(MAPS).toEqual([
      { id: "arena-3d-01", name: "Arena" },
      { id: "citadel-01", name: "Citadel" },
    ]);
    expect(mapName("citadel-01")).toBe("Citadel");
    expect(mapName("arena-01")).toBeUndefined();
  });
});

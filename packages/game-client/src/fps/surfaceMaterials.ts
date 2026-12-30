/**
 * The materials of the map: a scanned pattern with its relief, tinted by the map's colours,
 * and darker where little of the sky is seen. One draw reads two pictures and the shading,
 * which an ordinary laptop can do at 60 fps. Reflections of the sky are only for guns and gear.
 */
import type { Map3d } from "@pragyan0000/arena-game-core";
import { Color, DataTexture, LinearFilter, MeshPhongMaterial, RedFormat, type Texture, Vector2 } from "three";
import type { MaterialMaps } from "./assets.js";

/** The size of one cell of the shading, in world units. */
const CELL = 10;
/** As high as this, a wall takes all the light it can. */
const TALL = 130;

/** What all materials of a renderer share about the map. */
export interface Shading {
  readonly openness: { value: Texture };
  readonly size: { value: Vector2 };
}
export const noShading = (): Shading => ({ openness: { value: openTexture(new Uint8Array([255]), 1, 1) }, size: { value: new Vector2(1, 1) } });

/** Changes the shading to that of this map. */
export function shade(shading: Shading, map: Map3d): void {
  const { cells, columns, rows } = opennessOf(map);
  shading.openness.value.dispose();
  shading.openness.value = openTexture(cells, columns, rows);
  shading.size.value.set(map.width, map.depth);
}

/** From 0 to 255: how much of the sky each place on the ground sees. Close to a wall it is less, and least in a corner. */
export function opennessOf({ width, depth, solids }: Map3d): { readonly cells: Uint8Array; readonly columns: number; readonly rows: number } {
  const [columns, rows] = [Math.ceil(width / CELL), Math.ceil(depth / CELL)];
  const blocked = new Float32Array(columns * rows);
  for (const { min, max } of solids) {
    if (max.y <= 0) continue;
    const height = Math.min(1, max.y / TALL);
    const [x0, x1] = [Math.max(0, Math.round(min.x / CELL)), Math.min(columns, Math.round(max.x / CELL))];
    const [z0, z1] = [Math.max(0, Math.round(min.z / CELL)), Math.min(rows, Math.round(max.z / CELL))];
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) blocked[z * columns + x] = Math.max(blocked[z * columns + x]!, height);
  }
  const near = blurred(blocked, columns, rows, 2);
  const far = blurred(blocked, columns, rows, 9);
  const cells = Uint8Array.from(near, (value, i) => Math.round(255 * Math.max(0.24, 1 - 0.5 * value - 0.5 * far[i]!)));
  return { cells, columns, rows };
}

/** The mean of the cells around each one, twice, which makes it soft. */
function blurred(cells: Float32Array, columns: number, rows: number, reach: number): Float32Array {
  let from = cells;
  for (let pass = 0; pass < 2; pass++) {
    for (const [step, length, lines, next] of [
      [1, columns, rows, columns],
      [columns, rows, columns, 1],
    ] as const) {
      const to = new Float32Array(from.length);
      for (let line = 0; line < lines; line++) {
        // Outside the map there is wall.
        const at = (i: number) => (i < 0 || i >= length ? 1 : from[line * next + i * step]!);
        let sum = 0;
        for (let i = -reach; i <= reach; i++) sum += at(i);
        for (let i = 0; i < length; i++) {
          to[line * next + i * step] = sum / (2 * reach + 1);
          sum += at(i + reach + 1) - at(i - reach);
        }
      }
      from = to;
    }
  }
  return from;
}

function openTexture(cells: Uint8Array, columns: number, rows: number): DataTexture {
  const texture = new DataTexture(cells as Uint8Array<ArrayBuffer>, columns, rows, RedFormat);
  // A row is as many bytes as cells.
  texture.unpackAlignment = 1;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export interface SurfaceLook {
  /** How much it shines where its pattern is smooth, from 0 to 1. */
  readonly shine: number;
  readonly relief: number;
  /** How bright without a pattern, as its mean would be. */
  readonly plain: number;
}

/** Without `maps`, only colours. */
export function surfaceMaterial(maps: MaterialMaps | undefined, { shine, relief, plain }: SurfaceLook, shading: Shading): MeshPhongMaterial {
  const material = new MeshPhongMaterial({ vertexColors: true, shininess: 34, specular: new Color().setScalar(shine) });
  if (maps) {
    material.map = maps.color;
    material.normalMap = maps.relief;
    material.normalScale.setScalar(relief);
  } else material.color.setScalar(plain);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { openness: shading.openness, mapSize: shading.size });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPlace = (modelMatrix * vec4(position, 1.0)).xyz;\nvFacing = mat3(modelMatrix) * normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;\nuniform sampler2D openness;\nuniform vec2 mapSize;")
      .replace("#include <color_fragment>", WEATHER)
      .replace("#include <specularmap_fragment>", SHINE)
      .replace("#include <normal_fragment_maps>", RELIEF)
      .replace("#include <aomap_fragment>", OPENNESS);
  };
  return material;
}

/** Large, faint stains, so that no pattern is seen to repeat, and dirt where walls meet the ground. */
const WEATHER = /* glsl */ `
#include <color_fragment>
float stain = sin(vPlace.x * 0.0131 + 1.7 * sin(vPlace.z * 0.0173 + vPlace.y * 0.021)) * sin(vPlace.z * 0.0119 + 1.3 * sin(vPlace.x * 0.0207 - vPlace.y * 0.017));
diffuseColor.rgb *= 1.0 + 0.09 * stain;
float upright = 1.0 - smoothstep(0.3, 0.7, abs(vFacing.y));
diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.66, 0.6, 0.53), vec3(1.0), smoothstep(-4.0, 52.0 + 22.0 * stain, vPlace.y)), upright);
`;
const SHINE = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 surfaceRelief = texture2D(normalMap, vNormalMapUv).xyz;
  float specularStrength = (1.0 - surfaceRelief.b) * (1.0 - surfaceRelief.b) * 3.0;
#else
  float specularStrength = 0.5;
#endif
`;
const RELIEF = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec2 lean = (surfaceRelief.xy * 2.0 - 1.0) * normalScale;
  normal = normalize(tbn * vec3(lean, sqrt(clamp(1.0 - dot(lean, lean), 0.05, 1.0))));
#endif
`;
/** The ground looks up its own place, and a wall the ground in front of it. Higher up there is more light. */
const OPENNESS = /* glsl */ `
float flatOnTop = smoothstep(0.5, 0.8, vFacing.y) * smoothstep(3.0, 9.0, vPlace.y);
float open = texture2D(openness, (vPlace.xz + vFacing.xz * 26.0) / mapSize).r;
open = mix(open, 1.0, max(0.75 * smoothstep(20.0, 260.0, vPlace.y), 0.85 * flatOnTop));
open *= mix(1.0, mix(0.72, 1.0, smoothstep(0.0, 34.0, vPlace.y)), upright);
// What faces down is lit by the ground.
open = mix(open, max(open, 0.7), smoothstep(0.5, 0.9, -vFacing.y));
reflectedLight.indirectDiffuse *= open;
reflectedLight.directDiffuse *= mix(0.86, 1.0, open);
`;

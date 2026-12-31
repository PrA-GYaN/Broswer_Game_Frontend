/** Pictures for what is only there for a moment, made here: flashes, dust, holes and soft shadows. */
import { AdditiveBlending, CanvasTexture, Color, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, ShaderMaterial, type Texture } from "three";
import { COLORS } from "../render/colors.js";

function picture(size: number, draw: (context: CanvasRenderingContext2D, middle: number) => void): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!, size / 2);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
function glow(context: CanvasRenderingContext2D, x: number, y: number, radius: number, stops: ReadonlyArray<readonly [number, string]>): void {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  context.fillStyle = gradient;
  context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}
/** The same numbers every time. */
function dice(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** A cloud of dust, white, to be tinted. */
export const dustPicture = () =>
  picture(128, (context, middle) => {
    const random = dice(7);
    for (let i = 0; i < 26; i++) {
      const [angle, away] = [random() * 2 * Math.PI, random() * middle * 0.52];
      glow(context, middle + away * Math.cos(angle), middle + away * Math.sin(angle), middle * (0.2 + 0.24 * random()), [
        [0, "rgb(255 255 255 / 0.3)"],
        [1, "rgb(255 255 255 / 0)"],
      ]);
    }
  });

/** Fire from a barrel, seen from the front: a bright core and uneven rays. */
const flashPicture = () =>
  picture(128, (context, middle) => {
    const random = dice(11);
    context.globalCompositeOperation = "lighter";
    for (let i = 0; i < 11; i++) {
      const [angle, length, width] = [(i / 11) * 2 * Math.PI + random() * 0.4, middle * (0.45 + 0.5 * random()), 0.1 + 0.1 * random()];
      const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, length);
      gradient.addColorStop(0, "rgb(255 225 160 / 0.9)");
      gradient.addColorStop(1, "rgb(255 120 20 / 0)");
      context.fillStyle = gradient;
      context.beginPath();
      context.moveTo(middle, middle);
      context.lineTo(middle + length * Math.cos(angle - width), middle + length * Math.sin(angle - width));
      context.lineTo(middle + length * Math.cos(angle + width), middle + length * Math.sin(angle + width));
      context.fill();
    }
    glow(context, middle, middle, middle * 0.6, [
      [0, "rgb(255 250 230 / 1)"],
      [0.4, "rgb(255 190 90 / 0.7)"],
      [1, "rgb(255 120 20 / 0)"],
    ]);
  });

/** A hole with its chipped edge. */
export const holePicture = () =>
  picture(64, (context, middle) => {
    const random = dice(3);
    glow(context, middle, middle, middle, [
      [0.3, "rgb(40 34 28 / 0.55)"],
      [1, "rgb(40 34 28 / 0)"],
    ]);
    context.fillStyle = "rgb(226 214 196 / 0.75)";
    context.beginPath();
    for (let i = 0; i < 14; i++) {
      const [angle, away] = [(i / 14) * 2 * Math.PI, middle * (0.4 + 0.24 * random())];
      context.lineTo(middle + away * Math.cos(angle), middle + away * Math.sin(angle));
    }
    context.fill();
    glow(context, middle, middle, middle * 0.42, [
      [0, "rgb(8 7 6 / 1)"],
      [0.6, "rgb(14 12 10 / 0.95)"],
      [1, "rgb(40 34 28 / 0)"],
    ]);
  });

const shadowPicture = () =>
  picture(64, (context, middle) =>
    glow(context, middle, middle, middle, [
      [0, "rgb(0 0 0 / 0.62)"],
      [0.45, "rgb(0 0 0 / 0.36)"],
      [1, "rgb(0 0 0 / 0)"],
    ]),
  );

/** Below somebody's feet, so that they stand on the ground and don't float over it. */
export function softShadow(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  const mesh = new Mesh(new PlaneGeometry(62, 62).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: shadowPicture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  mesh.renderOrder = 1;
  return mesh;
}

/** Two crossed pictures along the barrel and one across it. Its size is that of a pistol's. */
export function flash(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  // Light adds up in any order, so both sides are drawn at once.
  const material = new MeshBasicMaterial({ map: flashPicture(), transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, blending: AdditiveBlending, toneMapped: false });
  const mesh = new Mesh(new PlaneGeometry(15, 15).rotateY(Math.PI / 2), material);
  mesh.add(new Mesh(new PlaneGeometry(24, 9).translate(7, 0, 0), material), new Mesh(new PlaneGeometry(24, 9).rotateX(Math.PI / 2).translate(7, 0, 0), material));
  mesh.visible = false;
  return mesh;
}

export type ZoneWall = Mesh<CylinderGeometry, ShaderMaterial>;
/** A see-through curtain of radius 1 and height 1, to be scaled: bright at the ground, with bands that rise. */
export function zoneWall(color: number, strength: number): ZoneWall {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { color: { value: new Color(color) }, strength: { value: strength }, time: { value: 0 }, radius: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      void main() {
        vAt = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      uniform vec3 color;
      uniform float strength;
      uniform float time;
      uniform float radius;
      void main() {
        vec2 at = vec2(vAt.x * radius * 6.2832 / 46.0, vAt.y * 500.0 / 46.0 - time * 0.35);
        // Hexagons.
        vec2 cell = vec2(1.0, 1.7320508);
        vec2 a = mod(at, cell) - cell * 0.5;
        vec2 b = mod(at + cell * 0.5, cell) - cell * 0.5;
        vec2 p = abs(dot(a, a) < dot(b, b) ? a : b);
        float edge = smoothstep(0.42, 0.5, max(p.x, dot(p, vec2(0.5, 0.8660254))));
        float fade = pow(1.0 - vAt.y, 1.6);
        float band = 0.5 + 0.5 * sin(vAt.y * 40.0 - time * 2.2);
        gl_FragColor = vec4(color * (1.0 + 0.5 * edge), strength * (0.34 + 0.75 * edge + 0.16 * band) * fade + 0.5 * strength * smoothstep(0.03, 0.0, vAt.y));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new CylinderGeometry(1, 1, 1, 128, 1, true), material);
  mesh.visible = false;
  mesh.renderOrder = 3;
  return mesh;
}
export const ZONE_COLORS = { now: COLORS.zoneEdge, next: COLORS.nextZone } as const;

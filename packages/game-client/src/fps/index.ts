/**
 * The 3D mode. An entry point of its own, because it brings Three.js, which Classic must
 * not download: load it with a dynamic import, and never from ../index.ts.
 */
export { Game3d, type Game3dOptions } from "./Game3d.js";

/** The palette of the arena. The HUD in apps/web uses the same colours. */
export const COLORS = {
  border: 0x080b14,
  floor: 0x131a2b,
  grid: 0x1d2740,
  wall: 0x3a4a73,
  self: 0x4fd1ff,
  others: [0xff7a59, 0xffc145, 0xb18cff, 0xff6fae, 0x7ee081, 0xf2f2f2, 0xd9a066],
  dead: 0x4a5270,
  shield: 0x9fe8ff,
  danger: 0xff2f4f,
  bullet: 0xfff6d6,
  muzzle: 0xffc966,
  zoneEdge: 0xff5d73,
  nextZone: 0xffffff,
  health: 0x4ade80,
  cooldownReset: 0xfacc15,
  hpBack: 0x000000,
} as const;

/** The same colour for the same player in every browser. */
export function colorOf(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS.others[hash % COLORS.others.length]!;
}

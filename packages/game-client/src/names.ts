/** Players have no names until game tokens exist (S5), so everyone sees the start of the session id. */
export function playerName(id: string): string {
  return `Player ${id.slice(0, 4)}`;
}

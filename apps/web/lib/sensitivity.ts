/** The mouse sensitivity of the 3D mode, remembered in this browser (F8-T04). */
export const MIN_SENSITIVITY = 0.2;
export const MAX_SENSITIVITY = 3;
const DEFAULT_SENSITIVITY = 1;

const STORAGE_KEY = "arena.sensitivity";

export function rememberedSensitivity(): number {
  try {
    const stored = Number.parseFloat(window.localStorage.getItem(STORAGE_KEY) ?? "");
    return stored >= MIN_SENSITIVITY && stored <= MAX_SENSITIVITY ? stored : DEFAULT_SENSITIVITY;
  } catch {
    return DEFAULT_SENSITIVITY;
  }
}

export function rememberSensitivity(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // It counts until the page is closed.
  }
}

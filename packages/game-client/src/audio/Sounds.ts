/**
 * The sounds of the arena (F7-T05), made by the browser itself: there are no files to load
 * or to license. Each is a burst of filtered noise, a falling tone, or both.
 */
import type { Weapon } from "@pragyan0000/arena-protocol";

interface Recipe {
  readonly seconds: number;
  readonly volume: number;
  /** Cut-off of the noise in Hz, at the start and at the end. */
  readonly noise?: readonly [from: number, to: number];
  /** Pitch of the tone in Hz, at the start and at the end. */
  readonly tone?: readonly [from: number, to: number];
}

const SHOTS: Readonly<Record<Weapon, Recipe>> = {
  laser: { seconds: 0.14, volume: 0.2, tone: [1400, 260] },
  pistol: { seconds: 0.13, volume: 0.45, noise: [3800, 500], tone: [260, 90] },
  smg: { seconds: 0.07, volume: 0.3, noise: [4600, 900], tone: [320, 140] },
  shotgun: { seconds: 0.3, volume: 0.6, noise: [2400, 180], tone: [150, 45] },
  sniper: { seconds: 0.42, volume: 0.65, noise: [6500, 250], tone: [210, 40] },
};
const OTHERS = {
  /** A magazine out, and one in. */
  reload: { seconds: 0.05, volume: 0.3, noise: [2600, 1500] },
  reloaded: { seconds: 0.07, volume: 0.35, noise: [3400, 1100], tone: [520, 420] },
  wall: { seconds: 0.05, volume: 0.15, noise: [1800, 500] },
  hit: { seconds: 0.1, volume: 0.4, noise: [900, 250], tone: [180, 80] },
  head: { seconds: 0.18, volume: 0.45, noise: [5200, 1600], tone: [1500, 900] },
  door: { seconds: 0.35, volume: 0.5, noise: [700, 160], tone: [95, 55] },
  blocked: { seconds: 0.16, volume: 0.25, tone: [900, 1300] },
} as const satisfies Record<string, Recipe>;
export type OtherSound = keyof typeof OTHERS;

/** Shots and impacts of others are quieter than the player's own. */
export const DISTANT = 0.4;

const STORAGE_KEY = "arena.muted";

export class Sounds {
  #context: AudioContext | undefined;
  #noise: AudioBuffer | undefined;
  #muted = readMuted();

  get muted(): boolean {
    return this.#muted;
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    try {
      window.localStorage.setItem(STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // Storage isn't allowed: it counts until the page is closed.
    }
  }

  /** Opens the audio device, which can take a while: better now than at the first shot. The player must have clicked by then. */
  prepare(): void {
    if (this.#muted || typeof AudioContext === "undefined") return;
    this.#context ??= new AudioContext();
    this.#noise ??= whiteNoise(this.#context);
  }

  /** `pan` is where it comes from: -1 is left and 1 is right. */
  shot(weapon: Weapon, volume = 1, pan = 0): void {
    this.#play(SHOTS[weapon], volume, pan);
  }

  play(sound: OtherSound, volume = 1, pan = 0): void {
    this.#play(OTHERS[sound], volume, pan);
  }

  dispose(): void {
    void this.#context?.close().catch(() => undefined);
    this.#context = undefined;
  }

  #play({ seconds, volume, noise, tone }: Recipe, scale: number, pan: number): void {
    if (this.#muted || scale < 0.01 || typeof AudioContext === "undefined") return;
    // Not there yet if the sound was off when the match began.
    const context = (this.#context ??= new AudioContext());
    if (context.state !== "running") {
      void context.resume().catch(() => undefined);
      return; // rather silent than all at once later
    }
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume * scale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    gain.connect(pan === 0 ? context.destination : panned(context, pan));
    if (noise) {
      const source = context.createBufferSource();
      source.buffer = this.#noise ??= whiteNoise(context);
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(noise[0], now);
      filter.frequency.exponentialRampToValueAtTime(noise[1], now + seconds);
      source.connect(filter).connect(gain);
      source.start(now, Math.random() * 0.5, seconds);
    }
    if (tone) {
      const source = context.createOscillator();
      source.type = "triangle";
      source.frequency.setValueAtTime(tone[0], now);
      source.frequency.exponentialRampToValueAtTime(tone[1], now + seconds);
      source.connect(gain);
      source.start(now);
      source.stop(now + seconds);
    }
  }
}

function panned(context: AudioContext, pan: number): AudioNode {
  const node = context.createStereoPanner();
  node.pan.value = pan;
  node.connect(context.destination);
  return node;
}

function whiteNoise(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return buffer;
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

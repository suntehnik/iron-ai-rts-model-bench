// mulberry32 on a numeric state stored in the world so that the simulation stays deterministic.
import type { World } from './types.ts';

export function rnd(w: { rng: number }): number {
  w.rng = (w.rng + 0x6d2b79f5) | 0;
  let t = w.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function makeRng(seed: number): { rng: number } { return { rng: seed | 0 }; }

export function rrange(w: { rng: number }, a: number, b: number): number { return a + (b - a) * rnd(w); }

export function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export type { World };

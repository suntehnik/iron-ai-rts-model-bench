// Seeded PRNG (mulberry32). The simulation never uses Math.random.
export interface Rng {
  s: number;
}

export function makeRng(seed: number): Rng {
  return { s: seed >>> 0 || 1 };
}

export function next(r: Rng): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function range(r: Rng, a: number, b: number): number {
  return a + (b - a) * next(r);
}

export function int(r: Rng, a: number, b: number): number {
  return Math.floor(range(r, a, b + 1));
}

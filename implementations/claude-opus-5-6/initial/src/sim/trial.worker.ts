import type { Design } from './catalog.ts';
import { trial, type TrialResult } from './match.ts';
export interface TrialJob { id: number; a: Design; b: Design; budget: number; crystals: boolean }
export interface TrialReply { id: number; score: number; runs: TrialResult[] }
/** Испытательный стенд считает бои в отдельном потоке, чтобы не задерживать кадр. */
self.onmessage = (e: MessageEvent<TrialJob>) => {
  const j = e.data, runs = [1, 2, 3, 4, 5].map((s) => trial(j.a, j.b, j.budget, s * 17, j.crystals));
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: j.id, score: runs.reduce((n, r) => n + r.score, 0) / runs.length, runs } satisfies TrialReply);
};

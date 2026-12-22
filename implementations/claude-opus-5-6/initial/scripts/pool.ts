import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
/** Раздаёт независимые задания по потокам: матчи детерминированы, порядок на результат не влияет. */
export async function pool<J, R>(url: string, jobs: J[], run: (j: J) => R | Promise<R>, done: (results: R[]) => void | Promise<void>): Promise<void> {
  if (!isMainThread) { if (workerData === url) parentPort!.on('message', (m: { i: number; j: J } | null) => { if (!m) process.exit(0); void Promise.resolve(run(m.j)).then((r) => parentPort!.postMessage({ i: m.i, r })); }); return; }
  const out: R[] = new Array(jobs.length), n = Math.min(jobs.length, Math.max(1, Math.min(4, availableParallelism())));
  let next = 0;
  await Promise.all(Array.from({ length: n }, () => new Promise<void>((ok, bad) => {
    const w = new Worker(new URL(url), { workerData: url, argv: process.argv.slice(2) });
    const feed = (): void => { if (next < jobs.length) { w.postMessage({ i: next, j: jobs[next] }); next++; } else { void w.terminate(); ok(); } };
    w.on('message', (m: { i: number; r: R }) => { out[m.i] = m.r; feed(); });
    w.on('error', bad);
    feed();
  })));
  await done(out);
}

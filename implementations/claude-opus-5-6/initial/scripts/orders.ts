// Помогают ли приказы игроку: целые матчи с фиксированными ответами агентов. node scripts/orders.ts [матчей] [уровни]
import { Ledger } from '../src/agents/billing.ts';
import { FixtureClient } from '../src/agents/fixtures.ts';
import { AgentManager } from '../src/agents/manager.ts';
import { Commander } from '../src/sim/commander.ts';
import { levelDef, PROTOTYPE } from '../src/sim/levels.ts';
import { createMatch, trial } from '../src/sim/match.ts';
import { pool } from './pool.ts';
const n = Number(process.argv[2] ?? 6), levels = (process.argv[3] ?? '0,1,2,3').split(',').map(Number);
/** idle — игрок ничего не делает; hints — только принимает предложения агентов; orders — ещё и отдаёт несколько приказов. */
const MODES = ['idle', 'hints', 'orders'] as const, jobs = levels.flatMap((l) => MODES.flatMap((m) => Array.from({ length: n }, (_, i) => ({ l, m, s: i + 1 }))));
await pool(import.meta.url, jobs, async ({ l, m, s }) => {
  const L = l ? levelDef(l) : PROTOTYPE, w = createMatch(L, s), foe = new Commander(1, L.doctrine, L.skill, s + 1), a = new AgentManager(w, 'ru', new FixtureClient(0), new Ledger(1e6, 1e6));
  a.autonomy = m === 'idle' ? 'off' : 'suggest';
  a.verify = async (x, y, f) => { const q = (d: typeof x): number => [1, 2, 3].reduce((k, i) => k + trial(d, f, 2600, i * 17, w.cfg.crystals).score, 0) / 3; return q(x) > q(y) + 0.05 && q(x) > -0.15; };
  const script: [number, string][] = m === 'orders' ? [[15, 'Усиль переднюю броню и поставь дальнобойную пушку'], [60, 'Построй ещё один завод'], [150, 'Построй электростанцию'], [200, 'Собери больше машин перед атакой'], [230, 'Нужно ещё два добытчика']] : [];
  while (w.winner < 0 && w.time < 1500) {
    if (script.length && w.time >= script[0]![0]) { await a.submit(script.shift()![1]); if (a.pending) a.confirm(); }
    foe.update(w); w.step(); for (const e of w.events) if (e.t === 'info' && e.side === 0) a.onInfo(e);
    if (w.tick % 100 === 0) { a.watch(); await new Promise((ok) => setTimeout(ok, 0)); if (a.pending) a.confirm(); }
  }
  return { w: w.winner, t: w.time };
}, (r) => { for (const l of levels) console.log(`уровень ${l}: ` + MODES.map((m) => { const q = r.filter((_, i) => jobs[i]!.l === l && jobs[i]!.m === m); return `${m} ${q.filter((v) => v.w === 0).length}/${n} (${(q.reduce((k, v) => k + v.t, 0) / n / 60).toFixed(1)} мин)`; }).join(', ')); });

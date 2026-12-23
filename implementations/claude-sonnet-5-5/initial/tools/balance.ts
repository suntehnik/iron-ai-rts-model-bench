/** Безголовые матчи: правиловый командир играет за игрока против правилового противника уровня N. */
import { Game, TICKS_PER_SEC } from '../src/engine/game.ts';
import { makeCommanders, enemyProfile } from '../src/engine/ai.ts';

export interface MatchResult { level: number; seed: number; winner: number | null; time: number; kills: [number, number]; losses: [number, number]; mined: [number, number]; ms: number }

export type Proxy = 'standard' | 'cautious';
/** «Осторожный» игрок: держит оборону у базы и идёт в контратаку, только когда армия заметно больше увиденной вражеской. */
function cautious(g: Game, c: ReturnType<typeof makeCommanders>[number]): void {
  const orig = c.think.bind(c);
  let mode = '';
  c.think = () => {
    orig();
    if (g.tick % 20 !== 0) return;
    const mine = g.armyOf(0).length;
    const e = enemyProfile(g, 0);
    const go = mine >= 12 && mine >= 1.4 * e.n;
    const next = go ? 'advance' : 'defend';
    if (next !== mode) {
      mode = next;
      g.command(0, { type: 'set_plan', group: 'all', rule: { stance: next, waveSize: go ? 1 : 99, retreatHp: 0.3, focus: 'nearest', formation: 'screen' } });
    }
  };
}

export function runMatch(levelId: number, seed: number, maxSeconds = 900, mode: 'campaign' | 'arena' | 'aivai' = levelId === 0 ? 'arena' : 'campaign', proxy: Proxy = 'standard'): MatchResult {
  const t0 = Date.now();
  const g = new Game({ seed, levelId, mode, controllers: ['rule', 'rule'] });
  const cmd = makeCommanders(g);
  if (proxy === 'cautious' && cmd[0]) cautious(g, cmd[0]);
  const max = maxSeconds * TICKS_PER_SEC;
  while (g.winner === null && g.tick < max) {
    for (const c of cmd) c.think();
    g.step();
  }
  return {
    level: levelId, seed, winner: g.winner, time: Math.round(g.time),
    kills: [g.sides[0].stats.kills, g.sides[1].stats.kills], losses: [g.sides[0].stats.losses, g.sides[1].stats.losses],
    mined: [Math.round(g.sides[0].stats.mined), Math.round(g.sides[1].stats.mined)], ms: Date.now() - t0,
  };
}

const isMain = process.argv[1] && process.argv[1].endsWith('balance.ts');
if (isMain) {
  const levels = (process.argv[2] ?? '0').split(',').map(Number);
  const n = Number(process.argv[3] ?? 5);
  const maxS = Number(process.argv[4] ?? 900);
  const proxy = (process.argv[5] ?? 'standard') as Proxy;
  for (const L of levels) {
    let wins = 0, dur = 0;
    const rows: string[] = [];
    for (let s = 1; s <= n; s++) {
      const r = runMatch(L, s, maxS, undefined, proxy);
      if (r.winner === 0) wins++;
      dur += r.time;
      rows.push(`  seed ${s}: winner=${r.winner} t=${r.time}s kills=${r.kills} losses=${r.losses} mined=${r.mined} (${r.ms}ms)`);
    }
    console.log(`level ${L} [${proxy}]: player wins ${wins}/${n}, avg time ${Math.round(dur / n)}s`);
    for (const r of rows) console.log(r);
  }
}

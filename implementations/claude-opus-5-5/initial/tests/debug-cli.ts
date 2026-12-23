import { World } from '../src/sim/world';
import { getLevel } from '../src/sim/levels';
import { RuleAI } from '../src/sim/ai';
const lv = Number(process.argv[2] ?? 0), T = Number(process.argv[3] ?? 600);
const w = new World({ level: getLevel(lv), seed: 100 });
const a = new RuleAI(w, 0), b = new RuleAI(w, 1, getLevel(lv).doctrine);
while (w.t < T && !w.over) { a.update(); b.update(); w.step(); }
for (const team of [0, 1] as const) {
  const tm = w.teams[team];
  console.log(`team ${team}: metal ${tm.metal|0} comp ${tm.comp|0} pop ${w.pop(team)}/${w.popCap(team)} power ${tm.powerSupply}/${tm.powerDemand} design ${JSON.stringify(w.activeDesign(team))} tactics ${JSON.stringify(tm.tactics)}`);
  for (const f of w.buildings.filter(x => x.team === team && x.type === 'factory')) console.log('  factory prod', f.prod ? { p: f.prod.progress.toFixed(2), paid: f.prod.paid, cost: f.prod.stats.cost } : null, 'batchLeft', f.batchLeft, 'ids', f.batchIds.length);
  const rs = w.robots(team);
  const summary: Record<string, number> = {};
  for (const u of rs) { const k = `${u.waiting ? 'W' : ''}${u.wave ? 'V' : ''}${u.repairing ? 'R' : ''}${u.garrison ? 'G' : ''}@${Math.round(u.x)},${Math.round(u.y)}`; summary[k] = (summary[k] ?? 0) + 1; }
  console.log('  robots', rs.length, JSON.stringify(summary));
  console.log('  ai log', (team ? b : a).log.slice(-5).join(' | '));
}

import { runMatch } from './headless';
const args = process.argv.slice(2);
const levels = (args[0] ?? '0,1,2,3,4,5,6,7,8').split(',').map(Number);
const n = Number(args[1] ?? 4);
const maxTime = Number(args[2] ?? 1500);
for (const lv of levels) {
  let wins = 0, timeouts = 0, tsum = 0, ms = 0;
  const rows: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = runMatch(lv, 100 + i, maxTime);
    if (r.winner === 0) wins++;
    if (r.winner === -1) timeouts++;
    tsum += r.time; ms += r.ms;
    rows.push(`w=${r.winner} t=${r.time}s mined ${r.p0.mined}/${r.p1.mined} kills ${r.p0.kills}/${r.p1.kills} batches ${r.p0.batches}/${r.p1.batches}`);
  }
  console.log(`level ${lv}: player(rule AI) wins ${wins}/${n}, timeouts ${timeouts}, avg ${Math.round(tsum / n)}s game, ${Math.round(ms / n)}ms cpu`);
  if (process.env.VERBOSE) rows.forEach((r) => console.log('   ' + r));
}

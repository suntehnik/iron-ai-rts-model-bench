import { Match } from '../engine.js';
const levels = process.argv.slice(2).map(Number);
const trials = Number(process.env.TRIALS) || 1;
for (let l of levels.length ? levels : [1, 2, 3, 4, 5, 6, 7, 8, 11]) {
  let wins = 0,
    losses = 0,
    timeouts = 0,
    seconds = 0;
  for (let j = 0; j < trials; j++) {
    const m = new Match(l, false, l * 311 + 91 + 131 * j);
    m.fast = true;
    m.auto = true;
    const enemy = m.think.bind(m);
    m.think = (b) => {
      if (b.id) return enemy(b);
      if (b.queue.length < 2) m.execute(0, { type: 'design', gun: 1, armor: 1, count: 1 });
    };
    while (m.time < 360 && m.winner === null) m.step();
    if (m.winner === 0) wins++;
    else if (m.winner === 1) losses++;
    else timeouts++;
    seconds += m.time;
  }
  console.log('Level', l, { wins, losses, timeouts, meanSeconds: Math.round(seconds / trials) });
}

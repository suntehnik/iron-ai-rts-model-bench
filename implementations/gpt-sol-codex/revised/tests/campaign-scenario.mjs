import { Game } from '../public/engine.js';

export function runCampaignScenario(level, seed = 123) {
  const game = new Game({ level, seed });
  const siege = level >= 7;
  game.execute({
    type: 'design',
    parts: { armor: 'front', weapon: 'cannon' },
  });
  if (level === 6) game.execute({ type: 'tactic', plan: 'range' });
  if (siege) {
    game.execute({ type: 'tactic', plan: 'hold' });
    game.execute({ type: 'build', building: 'turret' });
  }
  game.execute({ type: 'produce', count: 3 });
  for (let i = 0; i < 3200 && !game.result; i++) {
    if (siege && i === 600) game.execute({ type: 'tactic', plan: 'range' });
    if (i % (siege ? 70 : 100) === 0) {
      const batch = game.execute({ type: 'produce', count: 3 });
      if (siege && !batch.ok) game.execute({ type: 'produce', count: 1 });
    }
    if (
      siege &&
      i % 270 === 120 &&
      game.economy[0].metal > 160 &&
      game.active(0, 'turret').length < 2
    ) {
      game.execute({ type: 'build', building: 'turret', workers: 2 });
    }
    game.step();
  }
  return game.result ?? 'timeout';
}

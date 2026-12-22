import { AgentService } from '../src/agents/service.ts';
import { fixturesProvider, rulesProvider } from '../src/agents/providers.ts';
import type { Provider } from '../src/agents/providers.ts';
import { makeUsage } from '../src/agents/usage.ts';
import { makeCommander, runCommander } from '../src/agents/commander.ts';
import { createWorld, step, DT } from '../src/sim/world.ts';
import type { World } from '../src/sim/types.ts';
import type { Lang } from '../src/i18n/index.ts';

export function run(w: World, seconds: number, ai: (0 | 1)[] = []) {
  const commanders = ai.map((s) => makeCommander(s));
  for (let i = 0; i < seconds / DT && w.winner === -1; i++) {
    for (const c of commanders) runCommander(w, c);
    step(w);
  }
  return w;
}

export function arena(seed = 1) {
  return createWorld({ levelId: 0, seed });
}

/** An agent service with a controllable clock. */
export function agents(world: World, kind: 'rules' | 'fixtures' | Provider = 'rules', lang: Lang = 'ru') {
  let clock = 0;
  const provider = typeof kind === 'object' ? kind : kind === 'rules' ? rulesProvider(() => world, 0) : fixturesProvider();
  const usage = makeUsage();
  const service = new AgentService({ world: () => world, side: 0, provider, usage, lang: () => lang, now: () => (clock += 1000) });
  return { service, usage };
}

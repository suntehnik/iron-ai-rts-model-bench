// One running match: fixed-step simulation, the rule AI and the player's agents.
import { AgentService } from './agents/service.ts';
import type { Outcome } from './agents/service.ts';
import { makeCommander, runCommander } from './agents/commander.ts';
import type { Commander } from './agents/commander.ts';
import { fixturesProvider, httpProvider, rulesProvider } from './agents/providers.ts';
import type { ProviderId } from './agents/providers.ts';
import { makeUsage } from './agents/usage.ts';
import type { Usage } from './agents/usage.ts';
import { getLang } from './i18n/index.ts';
import { DT, createWorld, step } from './sim/world.ts';
import type { World } from './sim/types.ts';

export type MatchMode = 'campaign' | 'arena' | 'spectate' | 'demo';

export interface MatchOptions {
  mode: MatchMode;
  levelId: number;
  seed: number;
  provider: ProviderId;
  balance: number;
  limit: number;
}

export class Match {
  world: World;
  mode: MatchMode;
  levelId: number;
  seed: number;
  usage: Usage;
  agents: AgentService;
  commanders: Commander[] = [];
  paused = false;
  speed = 1;
  private acc = 0;
  private observeAt = 0;
  onStep: (w: World) => void = () => {};
  onOutcome: (o: Outcome) => void = () => {};

  constructor(o: MatchOptions) {
    this.mode = o.mode;
    this.levelId = o.levelId;
    this.seed = o.seed;
    const spectator = o.mode === 'spectate' || o.mode === 'demo';
    this.world = createWorld({ levelId: o.levelId, seed: o.seed, mirrorMatch: spectator });
    this.commanders.push(makeCommander(1));
    if (spectator) this.commanders.push(makeCommander(0));
    this.usage = makeUsage(o.balance, o.limit);
    const provider = o.provider === 'http' ? httpProvider() : o.provider === 'fixtures' ? fixturesProvider() : rulesProvider(() => this.world, 0);
    this.agents = new AgentService({ world: () => this.world, side: 0, provider, usage: this.usage, lang: getLang });
  }

  /** Advance by real seconds; returns the interpolation factor between the last two ticks. */
  update(dt: number): number {
    if (this.paused || this.world.winner !== -1) return 1;
    this.acc = Math.min(this.acc + dt * this.speed, DT * 12);
    while (this.acc >= DT && this.world.winner === -1) {
      for (const c of this.commanders) runCommander(this.world, c);
      step(this.world);
      this.onStep(this.world);
      this.acc -= DT;
    }
    if (this.mode !== 'demo' && this.world.time >= this.observeAt) {
      this.observeAt = this.world.time + 1;
      void this.agents.observe().then((o) => o && this.onOutcome(o));
    }
    return this.acc / DT;
  }
}

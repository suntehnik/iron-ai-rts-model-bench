import type { Design } from './sim/catalog.ts';
import { Commander } from './sim/commander.ts';
import { levelDef, PROTOTYPE, type LevelDef } from './sim/levels.ts';
import { createMatch, type Mode } from './sim/match.ts';
import { TICK, type Side, type World, type WorldEvent } from './sim/world.ts';
import type { TrialJob, TrialReply } from './sim/trial.worker.ts';
import { Ledger } from './agents/billing.ts';
import { FixtureClient } from './agents/fixtures.ts';
import { HttpClient, type LlmClient } from './agents/llm.ts';
import { AgentManager, LlmGeneral } from './agents/manager.ts';
import type { Settings } from './ui/store.ts';

export type Info = Extract<WorldEvent, { t: 'info' }>;
/** Один матч: мир, правиловые командиры, агенты игрока и генералы LLM. Время симуляции отделено от кадров. */
export class Match {
  mode: Mode; level: LevelDef; world: World; agents: AgentManager; commanders: Commander[] = []; generals: LlmGeneral[] = [];
  speed = 1; alpha = 0; private acc = 0; ended = false;
  onEvents: (e: readonly WorldEvent[]) => void = () => {}; onInfo: (e: Info) => void = () => {}; onEnd: (winner: Side) => void = () => {};

  constructor(mode: Mode, n: number, seed: number, set: Settings, ledger: Ledger) {
    this.mode = mode; this.level = mode === 'prototype' || n === 0 ? PROTOTYPE : levelDef(n);
    const fair = mode === 'spectate', L = this.level;
    this.world = createMatch(L, seed, fair);
    const client = makeClient(set);
    this.agents = new AgentManager(this.world, set.lang, client, ledger); this.agents.autonomy = set.autonomy;
    if (fair) this.commanders.push(new Commander(0, 'balanced', 1, seed));
    this.commanders.push(new Commander(1, fair ? 'balanced' : L.doctrine, fair ? 1 : L.skill, seed + 1));
    // Включение LLM не меняет частоту решений: у обеих сторон один и тот же предел в LlmGeneral.
    if (set.enemyLlm) for (const c of this.commanders) this.generals.push(new LlmGeneral(this.world, c.side, set.lang, fair ? client : makeClient(set), c.doctrine, fair || set.provider === 'http' ? ledger : null));
  }
  get me(): Side | -1 { return this.mode === 'spectate' ? -1 : 0; }
  /** Продвигает симуляцию на прошедшее время кадра. Возвращает число выполненных шагов. */
  advance(dt: number): number {
    if (this.ended || !this.speed) return 0;
    this.acc += Math.min(dt, 0.25) * this.speed;
    let n = 0; const t0 = performance.now();
    while (this.acc >= TICK && !this.ended) {
      this.acc -= TICK; this.step(); n++;
      if (performance.now() - t0 > 45) { this.acc = Math.min(this.acc, TICK); break; } // медленное устройство: замедляем время, а не зависаем
    }
    this.alpha = Math.min(1, this.acc / TICK);
    return n;
  }
  step(): void {
    const w = this.world;
    for (const c of this.commanders) { c.delegated = this.generals.some((g) => g.side === c.side && g.active && g.decisions > 0); c.update(w); }
    for (const g of this.generals) g.update();
    w.step();
    this.onEvents(w.events);
    for (const e of w.events) if (e.t === 'info') { this.generals.find((g) => g.side === e.side)?.onInfo(e); if (e.side === this.me) this.agents.onInfo(e); this.onInfo(e); }
    if (this.me === 0 && w.tick % 100 === 0) this.agents.watch();
    if (w.winner >= 0 && !this.ended) { this.ended = true; this.onEnd(w.winner as Side); }
  }
  dispose(): void { this.agents.dispose(); for (const g of this.generals) g.dispose(); this.ended = true; }
}
export const makeClient = (s: Settings): LlmClient => (s.provider === 'http' ? new HttpClient() : new FixtureClient());

/** Обёртка над потоком испытательного стенда. */
export class TestStand {
  private w: Worker | null = null; private id = 0; private wait = new Map<number, (r: TrialReply) => void>(); private cache = new Map<string, Promise<TrialReply>>();
  run(a: Design, b: Design, crystals: boolean, budget = 2600): Promise<TrialReply> {
    const key = JSON.stringify([a, b, crystals, budget]); let p = this.cache.get(key);
    if (!p) {
      if (!this.w) { this.w = new Worker(new URL('./sim/trial.worker.ts', import.meta.url), { type: 'module' }); this.w.onmessage = (e: MessageEvent<TrialReply>) => { this.wait.get(e.data.id)?.(e.data); this.wait.delete(e.data.id); }; }
      const id = ++this.id; p = new Promise((ok) => { this.wait.set(id, ok); this.w!.postMessage({ id, a, b, budget, crystals } satisfies TrialJob); }); this.cache.set(key, p);
    }
    return p;
  }
}

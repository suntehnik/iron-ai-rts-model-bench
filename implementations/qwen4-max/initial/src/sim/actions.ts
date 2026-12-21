/** Structured actions: the only way an LLM (or UI) may change the game state. */
import type { Design } from './catalog';

export type Stance = 'attack' | 'defend' | 'retreat' | 'harass';
export type TargetPriority = 'nearest' | 'workers' | 'weakest';
export type BuildingType = 'hq' | 'factory' | 'power' | 'turret' | 'dock' | 'radar' | 'depot' | 'lab' | 'artillery';

export interface Tactics {
  stance: Stance;
  rangeFactor: number;      // desired engagement distance = weapon range * factor
  targetPriority: TargetPriority;
  retreatHp: number;        // auto-retreat below this hp fraction
  guardWorkers: boolean;
}

export const DEFAULT_TACTICS: Tactics = {
  stance: 'attack', rangeFactor: 0.9, targetPriority: 'nearest', retreatHp: 0.15, guardWorkers: false,
};

export type GameAction =
  | { type: 'design.set'; design: Design }
  | { type: 'production.batch'; size: number }
  | { type: 'production.components'; amount: number }
  | { type: 'production.workers'; count: number }
  | { type: 'tactics.set'; tactics: Partial<Tactics> }
  | { type: 'build.place'; building: BuildingType; site: string }
  | { type: 'build.cancel'; frameId: number }
  | { type: 'build.second'; frameId: number }
  | { type: 'economy.crystalReserve'; value: number };

export interface AgentResponse {
  reply: string;
  actions: GameAction[];
}

export function clampTactics(t: Partial<Tactics>): Tactics {
  const stance: Stance[] = ['attack', 'defend', 'retreat', 'harass'];
  const prio: TargetPriority[] = ['nearest', 'workers', 'weakest'];
  return {
    stance: t.stance && stance.includes(t.stance) ? t.stance : 'attack',
    rangeFactor: Math.min(1.1, Math.max(0.4, t.rangeFactor ?? 0.9)),
    targetPriority: t.targetPriority && prio.includes(t.targetPriority) ? t.targetPriority : 'nearest',
    retreatHp: Math.min(0.6, Math.max(0, t.retreatHp ?? 0.15)),
    guardWorkers: !!t.guardWorkers,
  };
}

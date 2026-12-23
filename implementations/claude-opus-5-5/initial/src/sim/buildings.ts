import type { Cost } from './parts';

export type BuildingType = 'hq' | 'factory' | 'power' | 'turret' | 'dock' | 'radar' | 'depot' | 'lab' | 'artillery';

export interface BuildingDef {
  size: number;
  hp: number;
  armor: number;
  cost: Cost;
  buildTime: number;
  /** positive = supply, negative = constant consumption (kW) */
  power: number;
  vision: number;
  weapon?: { dmg: number; cooldown: number; range: number; indirect: boolean; splash: number; pierce: number };
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  hq: { size: 5, hp: 3000, armor: 4, cost: { metal: 0, comp: 0, crystal: 0 }, buildTime: 60, power: 30, vision: 24, weapon: { dmg: 12, cooldown: 0.8, range: 8.5, indirect: false, splash: 0, pierce: 0.3 } },
  factory: { size: 4, hp: 900, armor: 3, cost: { metal: 220, comp: 30, crystal: 0 }, buildTime: 24, power: 0, vision: 18 },
  power: { size: 3, hp: 500, armor: 2, cost: { metal: 100, comp: 0, crystal: 0 }, buildTime: 14, power: 60, vision: 18 },
  turret: { size: 2, hp: 450, armor: 4, cost: { metal: 120, comp: 30, crystal: 0 }, buildTime: 12, power: -20, vision: 18, weapon: { dmg: 14, cooldown: 0.4, range: 15, indirect: false, splash: 0, pierce: 0.3 } },
  dock: { size: 3, hp: 500, armor: 2, cost: { metal: 140, comp: 20, crystal: 0 }, buildTime: 15, power: 0, vision: 18 },
  radar: { size: 2, hp: 350, armor: 1, cost: { metal: 160, comp: 40, crystal: 20 }, buildTime: 15, power: -40, vision: 40 },
  depot: { size: 3, hp: 450, armor: 2, cost: { metal: 180, comp: 0, crystal: 0 }, buildTime: 14, power: -10, vision: 18 },
  lab: { size: 3, hp: 600, armor: 2, cost: { metal: 250, comp: 80, crystal: 40 }, buildTime: 22, power: -50, vision: 18 },
  artillery: { size: 2, hp: 500, armor: 3, cost: { metal: 220, comp: 60, crystal: 30 }, buildTime: 18, power: -40, vision: 18, weapon: { dmg: 45, cooldown: 4, range: 28, indirect: true, splash: 2, pierce: 0 } },
};

export const BUILDABLE: BuildingType[] = ['power', 'factory', 'turret', 'dock', 'radar', 'depot', 'lab', 'artillery'];

/** factory consumption while producing, dock while repairing, assembler while converting */
export const POWER_USE = { factory: 25, dockRepair: 60, assembler: 15, workerMining: 2 };
export const DOCK_REPAIR = 25;
export const HQ_REPAIR = 6;
export const WORKER = { hp: 60, speed: 2.6, radius: 0.4, capacity: 20, mineRate: 10, crystalCapacity: 25, crystalRate: 5, cost: 50, trainTime: 6, vision: 14 };
export const START = { metal: 260, comp: 50, crystal: 0, workers: 4 };

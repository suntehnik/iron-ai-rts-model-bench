/** Каталог разрешённых деталей. Агент может только выбирать отсюда — числа принадлежат движку. */
export type Slot = 'chassis' | 'drive' | 'engine' | 'reactor' | 'armorFront' | 'armorSide' | 'weapon' | 'cooling' | 'module';
export const SLOTS: readonly Slot[] = ['chassis', 'drive', 'engine', 'reactor', 'armorFront', 'armorSide', 'weapon', 'cooling', 'module'];
export type Design = Record<Slot, string>;

export interface PartBase {
  id: string; tier: 1 | 2;
  mass: number; volume: number; power: number; // power > 0 — потребление, кВт
  metal: number; comps: number; crystals: number; time: number;
}
export interface Chassis extends PartBase { hp: number; volumeCap: number; stability: number; cool: number; sight: number; radius: number; k: number; mount: number }
export interface Drive extends PartBase { maxSpeed: number; eff: number; stability: number; turn: number }
export interface Engine extends PartBase { traction: number }
export interface Reactor extends PartBase { supply: number }
export interface Armor extends PartBase { value: number; reactive: boolean }
export interface Weapon extends PartBase {
  kind: 'bullet' | 'flame' | 'shell' | 'beam' | 'arc' | 'plasma' | 'rail';
  dmg: number; reload: number; range: number; minRange: number; pierce: number; splash: number;
  heat: number; recoil: number; needsStop: boolean; deploy: number; proj: number; track: number;
}
export interface Cooling extends PartBase { cool: number }
export interface Module extends PartBase { sightMul: number; fireMul: number; aim: number; repair: number }

type P = Partial<PartBase> & { id: string };
const base = <T extends object>(p: P & T): PartBase & T =>
  ({ tier: 1, mass: 0, volume: 0, power: 0, metal: 0, comps: 0, crystals: 0, time: 0, ...p }) as PartBase & T;

const W = { minRange: 0, pierce: 0, splash: 0, needsStop: false, deploy: 0, proj: 26, track: 0.9 };

export const CHASSIS: Chassis[] = [
  base({ id: 'light', mass: 4, metal: 28, comps: 5, time: 3.5, hp: 135, volumeCap: 11, stability: 4, cool: 3, sight: 24, radius: 0.75, k: 1, mount: 1 }),
  base({ id: 'medium', mass: 9, metal: 66, comps: 14, time: 6, hp: 330, volumeCap: 17, stability: 9, cool: 5, sight: 20, radius: 1.05, k: 1.7, mount: 1.12 }),
  base({ id: 'heavy', mass: 18, metal: 140, comps: 32, crystals: 20, time: 11, hp: 800, volumeCap: 28, stability: 15, cool: 8, sight: 18, radius: 1.45, k: 2.8, mount: 1.35 }),
];
export const DRIVES: Drive[] = [
  base({ id: 'wheels', mass: 2, metal: 8, comps: 3, time: 0.5, maxSpeed: 6, eff: 1, stability: 0, turn: 5 }),
  base({ id: 'tracks', mass: 5, metal: 18, comps: 4, time: 1, maxSpeed: 4, eff: 0.95, stability: 5, turn: 2.6 }),
  base({ id: 'legs', mass: 2.5, metal: 12, comps: 8, time: 1.2, maxSpeed: 4.6, eff: 0.95, stability: 4, turn: 7 }),
];
export const ENGINES: Engine[] = [
  base({ id: 'eco', mass: 1.5, volume: 2, power: 8, metal: 6, comps: 4, time: 0.5, traction: 15 }),
  base({ id: 'standard', mass: 3, volume: 3, power: 14, metal: 10, comps: 10, time: 1, traction: 27 }),
  base({ id: 'turbo', mass: 5, volume: 5, power: 26, metal: 16, comps: 24, time: 2, traction: 46 }),
];
export const REACTORS: Reactor[] = [
  base({ id: 'small', mass: 1.5, volume: 2, metal: 5, comps: 4, time: 0.5, supply: 26 }),
  base({ id: 'medium', mass: 3.5, volume: 4, metal: 10, comps: 13, time: 1, supply: 46 }),
  base({ id: 'large', mass: 7, volume: 7, metal: 18, comps: 30, time: 2, supply: 76 }),
];
// Масса, цена и время брони умножаются на коэффициент корпуса k.
export const ARMOR_FRONT: Armor[] = [
  base({ id: 'none', value: 0, reactive: false }),
  base({ id: 'light', mass: 1.6, metal: 10, time: 0.6, value: 6, reactive: false }),
  base({ id: 'heavy', mass: 4.2, metal: 26, time: 1.6, value: 17, reactive: false }),
  base({ id: 'reactive', tier: 2, mass: 3.4, metal: 28, comps: 8, crystals: 10, time: 2, value: 15, reactive: true }),
];
export const ARMOR_SIDE: Armor[] = [
  base({ id: 'none', value: 0, reactive: false }),
  base({ id: 'light', mass: 1.6, metal: 9, time: 0.6, value: 4, reactive: false }),
  base({ id: 'heavy', mass: 4.2, metal: 22, time: 1.4, value: 11, reactive: false }),
];
export const WEAPONS: Weapon[] = [
  base({ ...W, id: 'mg', kind: 'bullet', mass: 1, volume: 2, power: 2, metal: 12, comps: 6, time: 1, dmg: 6.4, reload: 0.24, range: 9.5, heat: 0.7, recoil: 2, proj: 34, track: 0.96 }),
  base({ ...W, id: 'flamer', kind: 'flame', mass: 2, volume: 3, power: 4, metal: 18, comps: 10, time: 1.5, dmg: 7.4, reload: 0.2, range: 5, pierce: 0.55, splash: 1, heat: 1.9, recoil: 2, proj: 16, track: 1 }),
  base({ ...W, id: 'cannon', kind: 'shell', mass: 3.5, volume: 4, power: 4, metal: 26, comps: 14, time: 2, dmg: 34, reload: 1.6, range: 12, heat: 8, recoil: 6, proj: 26, track: 0.8 }),
  base({ ...W, id: 'laser', kind: 'beam', mass: 2.5, volume: 3, power: 17, metal: 18, comps: 22, time: 2.5, dmg: 16, reload: 0.62, range: 11, pierce: 0.35, heat: 5.5, recoil: 1, proj: 999, track: 1 }),
  base({ ...W, id: 'longgun', kind: 'shell', mass: 7, volume: 6, power: 6, metal: 46, comps: 24, time: 3.5, dmg: 84, reload: 3.8, range: 18, pierce: 0.2, heat: 25, recoil: 12, needsStop: true, proj: 34, track: 0.62 }),
  base({ ...W, id: 'howitzer', kind: 'arc', mass: 8, volume: 7, power: 6, metal: 56, comps: 30, time: 4, dmg: 66, reload: 5, range: 26, minRange: 8, splash: 2.2, heat: 30, recoil: 12, needsStop: true, deploy: 1.4, proj: 12, track: 0 }),
  base({ ...W, id: 'plasma', kind: 'plasma', tier: 2, mass: 5, volume: 5, power: 22, metal: 36, comps: 34, crystals: 15, time: 4, dmg: 62, reload: 2, range: 11, pierce: 0.5, splash: 1.5, heat: 26, recoil: 5, proj: 17, track: 0.8 }),
  base({ ...W, id: 'railgun', kind: 'rail', tier: 2, mass: 7, volume: 6, power: 30, metal: 48, comps: 44, crystals: 25, time: 5, dmg: 125, reload: 4, range: 20, pierce: 0.8, heat: 48, recoil: 10, needsStop: true, proj: 999, track: 0.85 }),
];
export const COOLINGS: Cooling[] = [
  base({ id: 'none', cool: 0 }),
  base({ id: 'radiator', mass: 1.5, volume: 2, metal: 8, comps: 5, time: 0.5, cool: 5 }),
  base({ id: 'cryo', mass: 4, volume: 5, power: 4, metal: 14, comps: 16, time: 1.5, cool: 12 }),
];
export const MODULES: Module[] = [
  base({ id: 'none', sightMul: 1, fireMul: 1, aim: 0, repair: 0 }),
  base({ id: 'repair', mass: 1.5, volume: 3, power: 4, metal: 14, comps: 16, time: 1.5, sightMul: 1, fireMul: 1, aim: 0, repair: 5 }),
  base({ id: 'radar', mass: 1, volume: 2, power: 5, metal: 10, comps: 18, time: 1.5, sightMul: 1.3, fireMul: 1, aim: 0.05, repair: 0 }),
  base({ id: 'targeting', mass: 1, volume: 2, power: 6, metal: 8, comps: 22, time: 1.5, sightMul: 1, fireMul: 1.12, aim: 0.15, repair: 0 }),
];

export const PARTS: Record<Slot, readonly PartBase[]> = {
  chassis: CHASSIS, drive: DRIVES, engine: ENGINES, reactor: REACTORS, armorFront: ARMOR_FRONT,
  armorSide: ARMOR_SIDE, weapon: WEAPONS, cooling: COOLINGS, module: MODULES,
};
const index = new Map<string, PartBase>();
for (const s of SLOTS) for (const p of PARTS[s]) index.set(s + ':' + p.id, p);
export function part(slot: 'chassis', id: string): Chassis;
export function part(slot: 'drive', id: string): Drive;
export function part(slot: 'engine', id: string): Engine;
export function part(slot: 'reactor', id: string): Reactor;
export function part(slot: 'armorFront' | 'armorSide', id: string): Armor;
export function part(slot: 'weapon', id: string): Weapon;
export function part(slot: 'cooling', id: string): Cooling;
export function part(slot: 'module', id: string): Module;
export function part(slot: Slot, id: string): PartBase;
export function part(slot: Slot, id: string): PartBase {
  const p = index.get(slot + ':' + id);
  if (!p) throw new Error(`Неизвестная деталь ${slot}:${id}`);
  return p;
}
export const hasPart = (slot: string, id: unknown): boolean => typeof id === 'string' && index.has(slot + ':' + id);

export type BuildingType = 'hq' | 'factory' | 'power' | 'turret' | 'dock' | 'radar' | 'relay' | 'lab' | 'artillery';
export interface BuildingDef {
  type: BuildingType; metal: number; comps: number; crystals: number; time: number;
  hp: number; radius: number; sight: number; power: number; // power > 0 — потребление, < 0 — генерация
  range: number; dmg: number; reload: number; limit: number;
}
const B = { metal: 0, comps: 0, crystals: 0, time: 20, sight: 18, power: 0, range: 0, dmg: 0, reload: 1, limit: 4 };
export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  hq: { ...B, type: 'hq', hp: 8000, radius: 4.6, sight: 24, power: -140, range: 14, dmg: 32, reload: 0.7, limit: 1 },
  factory: { ...B, type: 'factory', metal: 260, comps: 40, time: 28, hp: 1900, radius: 3.6, power: 50, limit: 3 },
  power: { ...B, type: 'power', metal: 120, comps: 20, time: 20, hp: 950, radius: 2.4, power: -130, limit: 4 },
  turret: { ...B, type: 'turret', metal: 120, comps: 30, time: 14, hp: 720, radius: 1.5, power: 20, range: 15, dmg: 21, reload: 0.6, limit: 6 },
  dock: { ...B, type: 'dock', metal: 140, comps: 20, time: 16, hp: 750, radius: 2.3, power: 60, limit: 3 },
  radar: { ...B, type: 'radar', metal: 160, comps: 40, crystals: 20, time: 18, hp: 520, radius: 1.7, sight: 40, power: 40, limit: 1 },
  relay: { ...B, type: 'relay', metal: 180, time: 16, hp: 650, radius: 2.1, power: 10, limit: 2 },
  lab: { ...B, type: 'lab', metal: 250, comps: 80, crystals: 40, time: 24, hp: 950, radius: 2.5, power: 50, limit: 1 },
  artillery: { ...B, type: 'artillery', metal: 220, comps: 60, crystals: 30, time: 22, hp: 760, radius: 1.7, power: 40, range: 28, dmg: 95, reload: 5, limit: 2 },
};
export const BUILDABLE: BuildingType[] = ['factory', 'power', 'turret', 'dock', 'radar', 'relay', 'lab', 'artillery'];

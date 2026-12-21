// Static game data: parts, buildings, resource spots, campaign levels.
// The agent layer can only pick ids from these catalogs; numeric characteristics
// are calculated in engine.js from these definitions.

export const WORLD_W = 100;
export const WORLD_H = 60;
export const TEAM_IDS = ['player', 'enemy'];
export const HQ_POS = { player: { x: 16, y: 30 }, enemy: { x: 86, y: 30 } };
export const BASE_PADS = {
  player: [
    { x: 25, y: 30, role: 'factory' },
    { x: 22, y: 18, role: 'generator' },
    { x: 22, y: 42, role: 'any' },
    { x: 12.5, y: 17, role: 'any' },
    { x: 12.5, y: 43, role: 'any' },
    { x: 30, y: 21, role: 'any' },
    { x: 30, y: 39, role: 'any' },
    { x: 7, y: 30, role: 'any' },
  ],
  enemy: [
    { x: 75, y: 30, role: 'factory' },
    { x: 78, y: 18, role: 'generator' },
    { x: 78, y: 42, role: 'any' },
    { x: 87.5, y: 17, role: 'any' },
    { x: 87.5, y: 43, role: 'any' },
    { x: 70, y: 21, role: 'any' },
    { x: 70, y: 39, role: 'any' },
    { x: 93, y: 30, role: 'any' },
  ],
};
export const FORWARD_PADS = [
  { x: 35, y: 24, role: 'forward', side: 'player' },
  { x: 35, y: 36, role: 'forward', side: 'player' },
  { x: 41, y: 30, role: 'forward', side: 'player' },
  { x: 69, y: 25, role: 'forward', side: 'enemy' },
  { x: 69, y: 35, role: 'forward', side: 'enemy' },
  { x: 68, y: 30, role: 'forward', side: 'enemy' },
];

export const PART_CATALOG = {
  chassis: [
    { id: 'light', unlockLevel: 1, mass: 9, maxMass: 26, hp: 70, speed: 8.6, cost: { metal: 30, comp: 0 } },
    { id: 'medium', unlockLevel: 2, mass: 15, maxMass: 36, hp: 110, speed: 7.0, cost: { metal: 52, comp: 12 } },
    { id: 'heavy', unlockLevel: 1, mass: 24, maxMass: 52, hp: 160, speed: 5.4, cost: { metal: 78, comp: 26 } },
  ],
  armor: [
    { id: 'light', unlockLevel: 1, mass: 2.5, hp: 20, armor: 12, power: 2, cost: { metal: 8, comp: 2 } },
    { id: 'reinforced', unlockLevel: 1, mass: 6.5, hp: 55, armor: 38, power: 4, cost: { metal: 18, comp: 10 } },
    { id: 'reactive', unlockLevel: 6, lab: true, mass: 5.5, hp: 45, armor: 32, power: 6, blastResist: 0.25, cost: { metal: 34, comp: 20, crystal: 8 } },
  ],
  weapon: [
    { id: 'autocannon', unlockLevel: 1, mass: 2.5, power: 8, range: 8, dps: 16, burst: 0.55, heat: 5, minRange: 0, projectile: 'shell', cost: { metal: 18, comp: 4 } },
    { id: 'long_cannon', unlockLevel: 1, mass: 5.5, power: 16, range: 15, dps: 15, burst: 1.2, heat: 15, minRange: 2.5, brace: true, projectile: 'heavy_shell', cost: { metal: 24, comp: 8 } },
    { id: 'plasma', unlockLevel: 6, lab: true, mass: 5, power: 24, range: 10, dps: 25, burst: 0.9, heat: 11, minRange: 0, projectile: 'plasma', cost: { metal: 42, comp: 20, crystal: 10 } },
    { id: 'railgun', unlockLevel: 6, lab: true, mass: 7, power: 34, range: 20, dps: 26, burst: 1.8, heat: 26, minRange: 3, pierce: 0.5, projectile: 'rail', cost: { metal: 55, comp: 28, crystal: 16 } },
  ],
  drive: [
    { id: 'standard', unlockLevel: 1, mass: 4, power: 30, thrust: 1.0, cooling: 0, cost: { metal: 14, comp: 2 } },
    { id: 'forced', unlockLevel: 1, mass: 6, power: 46, thrust: 1.22, cooling: -1.5, boosted: true, cost: { metal: 22, comp: 8 } },
  ],
};

export const DEFAULT_DESIGN = {
  chassis: 'light',
  armor: 'light',
  weapon: 'autocannon',
  drive: 'standard',
};
export const PART_KINDS = ['chassis', 'armor', 'weapon', 'drive'];
export function findPart(kind, id) {
  return PART_CATALOG[kind].find((p) => p.id === id) || null;
}

export const BUILDING_CATALOG = {
  generator: { id: 'generator', unlockLevel: 1, cost: { metal: 110, comp: 10 }, hp: 300, buildTime: 7, powerCap: 80, powerUse: 0, pad: 'base', icon: 'bolt' },
  factory: { id: 'factory', unlockLevel: 1, cost: { metal: 200, comp: 50 }, hp: 480, buildTime: 12, powerUse: 35, pad: 'base', icon: 'factory', maxCount: 2, activePower: true },
  turret: { id: 'turret', unlockLevel: 2, cost: { metal: 120, comp: 30 }, hp: 260, buildTime: 7, powerUse: 20, pad: 'any', icon: 'turret', range: 15, dps: 35, burst: 0.8, indirect: false },
  repair: { id: 'repair', unlockLevel: 3, cost: { metal: 140, comp: 20 }, hp: 260, buildTime: 8, powerUse: 60, powerActive: true, pad: 'any', icon: 'repair', healRate: 25, healRadius: 5.5 },
  radar: { id: 'radar', unlockLevel: 4, cost: { metal: 160, comp: 40, crystal: 20 }, hp: 220, buildTime: 8, powerUse: 40, pad: 'any', icon: 'radar', vision: 40 },
  forward: { id: 'forward', unlockLevel: 5, cost: { metal: 180, comp: 0 }, hp: 220, buildTime: 7, powerUse: 10, pad: 'forward', icon: 'forward', dropoff: true },
  lab: { id: 'lab', unlockLevel: 6, cost: { metal: 250, comp: 80, crystal: 40 }, hp: 320, buildTime: 10, powerUse: 50, pad: 'base', icon: 'lab', maxCount: 1, tier2: true },
  artillery: { id: 'artillery', unlockLevel: 6, requiresLab: true, cost: { metal: 220, comp: 60, crystal: 30 }, hp: 300, buildTime: 10, powerUse: 40, pad: 'any', icon: 'artillery', range: 28, minRange: 6, dps: 22, burst: 3.0, indirect: true },
};
export const BUILD_ORDER = ['factory', 'generator', 'turret', 'repair', 'radar', 'forward', 'lab', 'artillery'];

export const METAL_SPOTS = [
  { x: 29, y: 21, amount: 650, type: 'metal', side: 'player' },
  { x: 29, y: 39, amount: 650, type: 'metal', side: 'player' },
  { x: 45, y: 22, amount: 900, type: 'metal', side: 'mid' },
  { x: 45, y: 38, amount: 900, type: 'metal', side: 'mid' },
  { x: 55, y: 22, amount: 900, type: 'metal', side: 'mid' },
  { x: 55, y: 38, amount: 900, type: 'metal', side: 'mid' },
  { x: 71, y: 21, amount: 650, type: 'metal', side: 'enemy' },
  { x: 71, y: 39, amount: 650, type: 'metal', side: 'enemy' },
];
export const CRYSTAL_SPOTS = [
  { x: 47.5, y: 30, amount: 260, type: 'crystal', side: 'mid' },
  { x: 52.5, y: 30, amount: 260, type: 'crystal', side: 'mid' },
];

const LEVEL_BASE = [
  null,
  { id: 1, seed: 101, nameKey: 'level.1.name', descKey: 'level.1.desc', doctrineKey: 'level.1.doctrine', terrain: 'training', enemyIncome: 0.70, enemyChassis: ['light'], enemyTier: 1, garrison: 0, hqMul: 1.0, aiMode: 'balanced', batch: 1, queueTarget: 2, playerBuildings: ['generator', 'factory'] },
  { id: 2, seed: 202, nameKey: 'level.2.name', descKey: 'level.2.desc', doctrineKey: 'level.2.doctrine', terrain: 'woods', enemyIncome: 0.85, enemyChassis: ['light', 'medium'], enemyTier: 1, garrison: 0, hqMul: 1.0, aiMode: 'balanced', batch: 1, queueTarget: 2, playerBuildings: ['generator', 'factory', 'turret'] },
  { id: 3, seed: 303, nameKey: 'level.3.name', descKey: 'level.3.desc', doctrineKey: 'level.3.doctrine', terrain: 'swamp', enemyIncome: 0.95, enemyChassis: ['light', 'medium'], enemyTier: 1, garrison: 0, hqMul: 1.0, aiMode: 'balanced', batch: 1, queueTarget: 3, playerBuildings: ['generator', 'factory', 'turret', 'repair'] },
  { id: 4, seed: 404, nameKey: 'level.4.name', descKey: 'level.4.desc', doctrineKey: 'level.4.doctrine', terrain: 'thicket', enemyIncome: 1.0, enemyChassis: ['light', 'medium', 'heavy'], enemyTier: 1, garrison: 0, hqMul: 1.0, aiMode: 'balanced', batch: 1, queueTarget: 3, playerBuildings: ['generator', 'factory', 'turret', 'repair', 'radar'] },
  { id: 5, seed: 505, nameKey: 'level.5.name', descKey: 'level.5.desc', doctrineKey: 'level.5.doctrine', terrain: 'gorge', gateY: 30, enemyIncome: 1.10, enemyChassis: ['light', 'medium', 'heavy'], enemyTier: 1, garrison: 2, hqMul: 1.0, aiMode: 'defensive', batch: 1, queueTarget: 3, playerBuildings: ['generator', 'factory', 'turret', 'repair', 'radar', 'forward'] },
  { id: 6, seed: 606, nameKey: 'level.6.name', descKey: 'level.6.desc', doctrineKey: 'level.6.doctrine', terrain: 'fortress', gateY: 30, enemyIncome: 1.05, enemyChassis: ['light', 'medium', 'heavy'], enemyTier: 2, garrison: 2, hqMul: 1.25, aiMode: 'defensive', batch: 1, queueTarget: 3, playerBuildings: ['generator', 'factory', 'turret', 'repair', 'radar', 'forward', 'lab', 'artillery'] },
  { id: 7, seed: 707, nameKey: 'level.7.name', descKey: 'level.7.desc', doctrineKey: 'level.7.doctrine', terrain: 'frontier', gateY: 20, enemyIncome: 1.15, enemyChassis: ['light', 'medium', 'heavy'], enemyTier: 2, garrison: 3, hqMul: 1.25, aiMode: 'aggressive', batch: 2, queueTarget: 4, playerBuildings: ['generator', 'factory', 'turret', 'repair', 'radar', 'forward', 'lab', 'artillery'] },
];

const ENEMY_BUILDS = {
  1: [
    { chassis: 'light', armor: 'light', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'light', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'light', armor: 'light', weapon: 'long_cannon', drive: 'standard' },
  ],
  2: [
    { chassis: 'medium', armor: 'light', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'light', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'medium', armor: 'light', weapon: 'long_cannon', drive: 'standard' },
  ],
  3: [
    { chassis: 'medium', armor: 'light', weapon: 'long_cannon', drive: 'standard' },
    { chassis: 'medium', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'light', armor: 'light', weapon: 'long_cannon', drive: 'forced' },
  ],
  4: [
    { chassis: 'medium', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' },
    { chassis: 'heavy', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' },
    { chassis: 'medium', armor: 'reinforced', weapon: 'autocannon', drive: 'forced' },
    { chassis: 'heavy', armor: 'light', weapon: 'long_cannon', drive: 'standard' },
  ],
  5: [
    { chassis: 'medium', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' },
    { chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' },
    { chassis: 'heavy', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' },
  ],
  6: [
    { chassis: 'medium', armor: 'reinforced', weapon: 'long_cannon', drive: 'forced' },
    { chassis: 'medium', armor: 'reactive', weapon: 'plasma', drive: 'forced' },
    { chassis: 'heavy', armor: 'reactive', weapon: 'railgun', drive: 'forced' },
    { chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' },
  ],
  7: [
    { chassis: 'medium', armor: 'reinforced', weapon: 'long_cannon', drive: 'forced' },
    { chassis: 'medium', armor: 'reactive', weapon: 'plasma', drive: 'forced' },
    { chassis: 'heavy', armor: 'reactive', weapon: 'railgun', drive: 'forced' },
    { chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'forced' },
  ],
};

export function getLevel(n) {
  const levelNum = Math.max(1, Math.floor(Number(n) || 1));
  if (levelNum <= 7) {
    return { ...LEVEL_BASE[levelNum], enemyBuilds: ENEMY_BUILDS[levelNum], endless: false, waves: levelNum >= 7 };
  }
  const step = levelNum - 8;
  const seed = 800 + levelNum * 97;
  const gateY = 16 + (seed % 29);
  const builds = levelNum <= 10 ? ENEMY_BUILDS[7] : [
    { chassis: 'heavy', armor: 'reactive', weapon: 'railgun', drive: 'forced' },
    { chassis: 'medium', armor: 'reactive', weapon: 'plasma', drive: 'forced' },
    { chassis: 'heavy', armor: 'reactive', weapon: 'plasma', drive: 'forced' },
    { chassis: 'medium', armor: 'reinforced', weapon: 'railgun', drive: 'forced' },
  ];
  return {
    id: levelNum, seed, nameKey: 'level.endless.name', descKey: 'level.endless.desc', doctrineKey: 'level.endless.doctrine',
    terrain: 'endless', gateY, endless: true, enemyIncome: 1.15 * Math.pow(1.05, step + 1),
    enemyChassis: ['light', 'medium', 'heavy'], enemyTier: 2, garrison: Math.min(6, 3 + Math.floor(step / 2)),
    hqMul: 1.25, aiMode: 'aggressive', batch: 2, queueTarget: Math.min(6, 4 + Math.floor(step / 3)),
    enemySecondFactory: step >= 3,
    playerBuildings: ['generator', 'factory', 'turret', 'repair', 'radar', 'forward', 'lab', 'artillery'],
    enemyBuilds: builds, endless: true, waves: true,
  };
}

export function isPlayerBuildingAvailable(level, teamState, buildingId) {
  const def = BUILDING_CATALOG[buildingId];
  if (!def) return false;
  if (!level.playerBuildings.includes(buildingId)) return false;
  if (def.requiresLab && !teamState.buildings.some((b) => b.built && b.type === 'lab')) return false;
  if (def.maxCount && teamState.buildings.filter((b) => b.built && b.type === buildingId).length >= def.maxCount) return false;
  return true;
}

export function enemyGarrisonConfig(level) {
  if (level.id <= 2) return { chassis: 'light', armor: 'reinforced', weapon: 'autocannon', drive: 'standard' };
  if (level.id <= 4) return { chassis: 'medium', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' };
  if (level.enemyTier >= 2) return { chassis: 'heavy', armor: 'reactive', weapon: 'long_cannon', drive: 'forced' };
  return { chassis: 'heavy', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' };
}

export function enemyVanguardConfig(level) {
  // The opening vanguard is deliberately a mid-weight unit; the strongest
  // chassis stay in the production rotation so early rushes remain fair.
  const idx = level.id <= 2 ? 0 : level.id <= 5 ? 1 : level.id === 6 ? 2 : 3;
  return level.enemyBuilds[Math.min(idx, level.enemyBuilds.length - 1)];
}

export function enemyPrebuilt(level) {
  const list = [];
  if (level.id >= 2) list.push('turret');
  if (level.id >= 3) list.push('repair');
  if (level.id >= 4) { list.push('radar'); list.push('turret'); }
  if (level.id >= 5) { list.push('forward'); list.push('turret'); }
  if (level.id >= 6) { list.push('lab'); list.push('artillery'); }
  if (level.id >= 7) { list.push('repair'); list.push('artillery'); }
  if (level.endless) {
    const extra = Math.min(3, Math.floor((level.id - 8) / 2));
    for (let i = 0; i < extra; i++) list.push(i % 2 ? 'turret' : 'repair');
  }
  return list;
}

export const COST_KEYS = ['metal', 'comp', 'crystal'];
export function zeroCost() { return { metal: 0, comp: 0, crystal: 0 }; }
export function addCost(a, b, times = 1) {
  for (const k of COST_KEYS) a[k] = (a[k] || 0) + (b[k] || 0) * times;
  return a;
}

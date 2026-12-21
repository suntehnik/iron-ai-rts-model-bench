import {
  BUILDING_CATALOG,
  computeBlueprintStats,
  createDefaultBlueprint,
  createLightScoutBlueprint,
  validateBlueprint,
} from './catalog.ts';
import { hasLineOfSight, isPointVisibleToFaction, updateFogAndIntel } from './fog.ts';
import { generateMap, MAP_HEIGHT, MAP_WIDTH } from './map.ts';
import {
  findNearestWalkable,
  findPathAStar,
  FlowFieldCache,
  getTerrainAt,
  isCellWalkable,
  isDirectPathClear,
} from './pathfinding.ts';
import type {
  BlueprintProposal,
  BuildingEntity,
  BuildingPad,
  BuildingType,
  CampaignLevelConfig,
  CombatUnitEntity,
  FactionEconomy,
  FactionId,
  GameState,
  HarvesterEntity,
  LaneId,
  PadZone,
  ProjectileEntity,
  ResourceCost,
  RobotBlueprint,
  TacticalPlan,
  ValidationContext,
} from './types.ts';

let nextEntitySeq = 1;
function uid(prefix: string): string {
  return `${prefix}_${nextEntitySeq++}`;
}

const flowCache = new FlowFieldCache();

export function createDefaultTacticalPlan(): TacticalPlan {
  return {
    posture: 'advance',
    formation: 'wall',
    engagementRange: 'optimal',
    targetPriority: 'nearest',
    retreatHpThreshold: 0.25,
    protectHarvesters: true,
    focusLane: 'center',
  };
}

export function getValidationContextForFaction(
  state: GameState,
  faction: FactionId,
  extra: Partial<ValidationContext> = {}
): ValidationContext {
  const hasLab = state.buildings.some(
    (b) => b.faction === faction && !b.isScaffold && b.hp > 0 && b.type === 'laboratory'
  );
  return {
    requireCrystalsForHeavy: state.config.crystalsEnabled,
    requireLabForTier2: state.config.requireLabForTier2,
    hasLaboratory: hasLab,
    allowedChassis:
      faction === 'enemy' ? state.config.enemyAllowedChassis : ['light', 'medium', 'heavy'],
    ...extra,
  };
}

function spawnBuildingImmediate(
  buildings: BuildingEntity[],
  pads: BuildingPad[],
  faction: FactionId,
  type: BuildingType,
  pos: { x: number; y: number },
  padId: string | null,
  blueprint: RobotBlueprint,
  hpMult = 1.0
): BuildingEntity {
  const def = BUILDING_CATALOG[type];
  const maxHp = Math.round(def.maxHp * hpMult);
  const b: BuildingEntity = {
    id: uid('bldg'),
    faction,
    type,
    padId,
    x: pos.x,
    y: pos.y,
    radius: def.radius,
    hp: maxHp,
    maxHp,
    isScaffold: false,
    buildProgress: def.buildTimeSec,
    buildTimeSec: def.buildTimeSec,
    desiredBuilders: 1,
    assignedBuilderIds: [],
    costPaid: { ...def.cost },
    fireCooldown: 0,
    batchProgress: 0,
    batchAssembledCount: 0,
    batchUnitPaid: false,
    batchTargetCount: 3,
    activeBlueprint: { ...blueprint },
  };
  buildings.push(b);
  if (padId) {
    const pad = pads.find((p) => p.id === padId);
    if (pad) pad.occupiedById = b.id;
  }
  return b;
}

function spawnHarvester(
  harvesters: HarvesterEntity[],
  faction: FactionId,
  x: number,
  y: number
): HarvesterEntity {
  const h: HarvesterEntity = {
    id: uid('harv'),
    faction,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: faction === 'player' ? -0.4 : 2.7,
    hp: 150,
    maxHp: 150,
    carryKind: 'metal',
    carryAmount: 0,
    carryCap: 35,
    task: 'gather_metal',
    targetId: null,
    fleeTimer: 0,
    gatherTimer: 0,
    path: [],
    pathRefreshTimer: 0,
    stuckTimer: 0,
    lastX: x,
    lastY: y,
  };
  harvesters.push(h);
  return h;
}

export function spawnCombatUnit(
  state: GameState,
  faction: FactionId,
  blueprint: RobotBlueprint,
  x: number,
  y: number,
  isGarrison = false
): CombatUnitEntity {
  const ctx = getValidationContextForFaction(state, faction);
  const stats = computeBlueprintStats(blueprint, ctx);
  const walk = findNearestWalkable(state.map, x, y, stats.clearance);
  const facing = faction === 'player' ? -0.35 : 2.75;
  const u: CombatUnitEntity = {
    id: uid('unit'),
    faction,
    x: walk.x + 0.5,
    y: walk.y + 0.5,
    vx: 0,
    vy: 0,
    facing,
    turretAngle: facing,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    blueprint: { ...blueprint },
    stats,
    fireCooldown: 0,
    heat: 0,
    overheatedTimer: 0,
    deployTimer: stats.mustStopToFire ? stats.deployTime : 0,
    isGarrison,
    homeX: walk.x + 0.5,
    homeY: walk.y + 0.5,
    retreating: false,
    outOfCombatTimer: 5,
    targetId: null,
    path: [],
    pathRefreshTimer: 0,
    stuckTimer: 0,
    lastX: walk.x + 0.5,
    lastY: walk.y + 0.5,
  };
  state.units.push(u);
  return u;
}

export function createGameState(config: CampaignLevelConfig): GameState {
  nextEntitySeq = 1;
  flowCache.clear();
  const generated = generateMap(config);

  const playerBp = createDefaultBlueprint('player');
  const enemyBp =
    config.enemyAllowedChassis.length === 1 && config.enemyAllowedChassis[0] === 'light'
      ? createLightScoutBlueprint('enemy')
      : createDefaultBlueprint('enemy');

  const buildings: BuildingEntity[] = [];
  const harvesters: HarvesterEntity[] = [];

  // Player starting base: HQ + Power Plant + Factory
  spawnBuildingImmediate(
    buildings,
    generated.pads,
    'player',
    'hq',
    generated.playerHqPos,
    null,
    playerBp,
    1.0
  );
  const pPad1 = generated.pads.find((p) => p.id === 'pad_p_base_1')!;
  const pPad2 = generated.pads.find((p) => p.id === 'pad_p_base_2')!;
  spawnBuildingImmediate(buildings, generated.pads, 'player', 'power_plant', pPad1, pPad1.id, playerBp);
  spawnBuildingImmediate(buildings, generated.pads, 'player', 'factory', pPad2, pPad2.id, playerBp);

  // Enemy starting base: HQ + Power Plant + Factory (+ optional Campaign fortifications)
  spawnBuildingImmediate(
    buildings,
    generated.pads,
    'enemy',
    'hq',
    generated.enemyHqPos,
    null,
    enemyBp,
    config.enemyHqHpMultiplier
  );
  const ePad1 = generated.pads.find((p) => p.id === 'pad_e_base_1')!;
  const ePad2 = generated.pads.find((p) => p.id === 'pad_e_base_2')!;
  spawnBuildingImmediate(buildings, generated.pads, 'enemy', 'power_plant', ePad1, ePad1.id, enemyBp);
  spawnBuildingImmediate(buildings, generated.pads, 'enemy', 'factory', ePad2, ePad2.id, enemyBp);

  if (config.enemyStartsWithArtilleryTurret) {
    const ePad3 = generated.pads.find((p) => p.id === 'pad_e_base_3')!;
    spawnBuildingImmediate(
      buildings,
      generated.pads,
      'enemy',
      'artillery_turret',
      ePad3,
      ePad3.id,
      enemyBp
    );
  }
  if (config.enemyStartsWithSecondFactory) {
    const ePad4 = generated.pads.find((p) => p.id === 'pad_e_base_4')!;
    spawnBuildingImmediate(buildings, generated.pads, 'enemy', 'factory', ePad4, ePad4.id, enemyBp);
  }

  for (let i = 0; i < 3; i++) {
    spawnHarvester(
      harvesters,
      'player',
      generated.playerHqPos.x - 2 + i * 2.2,
      generated.playerHqPos.y + 4.2
    );
    spawnHarvester(
      harvesters,
      'enemy',
      generated.enemyHqPos.x - 2 + i * 2.2,
      generated.enemyHqPos.y - 4.2
    );
  }

  const mkEcon = (bp: RobotBlueprint, incomeMult: number): FactionEconomy => ({
    metal: 420,
    components: 210,
    crystals: 0,
    crystalReserve: 0,
    powerSupply: 260,
    powerDemand: 90,
    powerEfficiency: 1,
    batchSize: 3,
    currentBlueprint: bp,
    pendingProposal: null,
    tacticalPlan: createDefaultTacticalPlan(),
    emergencyHarvesterTimer: 0,
    incomeMultiplier: incomeMult,
    totalMetalGathered: 0,
    unitsProduced: 0,
    unitsLost: 0,
  });

  const state: GameState = {
    tick: 0,
    timeSec: 0,
    paused: false,
    speedMultiplier: 1,
    winner: null,
    config,
    map: generated.grid,
    pads: generated.pads,
    resources: generated.resources,
    wreckage: [],
    buildings,
    harvesters,
    units: [],
    projectiles: [],
    effects: [],
    factions: {
      player: mkEcon(playerBp, 1.0),
      enemy: mkEcon(enemyBp, config.enemyIncomeMultiplier),
    },
    fog: {
      player: new Uint8Array(MAP_WIDTH * MAP_HEIGHT),
      enemy: new Uint8Array(MAP_WIDTH * MAP_HEIGHT),
    },
    intel: {
      player: {
        spottedEnemyCombatCount: 0,
        spottedEnemyHarvesters: 0,
        spottedEnemyBuildings: 0,
        dominantEnemyChassis: 'unknown',
        dominantEnemyWeapon: 'unknown',
        lastContactSecAgo: null,
        hasRadarIntel: false,
      },
      enemy: {
        spottedEnemyCombatCount: 0,
        spottedEnemyHarvesters: 0,
        spottedEnemyBuildings: 0,
        dominantEnemyChassis: 'unknown',
        dominantEnemyWeapon: 'unknown',
        lastContactSecAgo: null,
        hasRadarIntel: false,
      },
    },
    lastContactTime: { player: null, enemy: null },
    events: [],
  };

  // Spawn enemy HQ garrison guards if configured
  for (let i = 0; i < config.enemyGarrisonCount; i++) {
    const gx = generated.enemyHqPos.x - 5 + (i % 3) * 3;
    const gy = generated.enemyHqPos.y + 4 + Math.floor(i / 3) * 2.5;
    spawnCombatUnit(state, 'enemy', enemyBp, gx, gy, true);
  }

  updateFogAndIntel(state);
  return state;
}

export function logEvent(
  state: GameState,
  faction: FactionId | 'system',
  code: string,
  text: string
): void {
  state.events.push({
    timeSec: Number(state.timeSec.toFixed(1)),
    faction,
    code,
    text,
  });
  if (state.events.length > 40) {
    state.events.shift();
  }
}

export function canAfford(econ: FactionEconomy, cost: ResourceCost): boolean {
  return (
    econ.metal >= cost.metal &&
    econ.components >= cost.components &&
    econ.crystals >= cost.crystals
  );
}

export function spendResources(econ: FactionEconomy, cost: ResourceCost): void {
  econ.metal = Math.max(0, econ.metal - cost.metal);
  econ.components = Math.max(0, econ.components - cost.components);
  econ.crystals = Math.max(0, econ.crystals - cost.crystals);
}

export function proposeBlueprint(
  state: GameState,
  faction: FactionId,
  proposed: RobotBlueprint,
  options: {
    instruction: string;
    explanation: string;
    maxCostRatio?: number;
    isCompromise?: boolean;
    conflictReason?: string;
    batchSize?: number;
    autoConfirm?: boolean;
  }
): BlueprintProposal {
  const econ = state.factions[faction];
  const prevCtx = getValidationContextForFaction(state, faction);
  const prevStats = computeBlueprintStats(econ.currentBlueprint, prevCtx);
  const valCtx = getValidationContextForFaction(state, faction, {
    previousCost: prevStats.cost,
    maxCostRatio: options.maxCostRatio,
  });
  const validation = validateBlueprint(proposed, valCtx);
  const proposal: BlueprintProposal = {
    instruction: options.instruction,
    proposedBlueprint: { ...proposed },
    validation,
    prevStats,
    nextStats: validation.stats,
    explanation: options.explanation,
    isCompromise: Boolean(options.isCompromise),
    conflictReason: options.conflictReason,
    batchSize: options.batchSize,
  };
  econ.pendingProposal = proposal;
  if (options.autoConfirm && validation.valid) {
    confirmPendingProposal(state, faction);
  }
  return proposal;
}

export function confirmPendingProposal(state: GameState, faction: FactionId): boolean {
  const econ = state.factions[faction];
  const prop = econ.pendingProposal;
  if (!prop || !prop.validation.valid) return false;
  econ.currentBlueprint = {
    ...prop.proposedBlueprint,
    id: `${faction}_mk_${state.tick}`,
  };
  if (prop.batchSize && prop.batchSize >= 1 && prop.batchSize <= 5) {
    econ.batchSize = prop.batchSize;
  }
  econ.pendingProposal = null;
  logEvent(
    state,
    faction,
    'BLUEPRINT_UPDATED',
    `${faction}: new batch blueprint (${econ.currentBlueprint.chassis}/${econ.currentBlueprint.armor}/${econ.currentBlueprint.weapon})`
  );
  return true;
}

export function cancelPendingProposal(state: GameState, faction: FactionId): void {
  state.factions[faction].pendingProposal = null;
}

export function applyTacticalPlan(
  state: GameState,
  faction: FactionId,
  patch: Partial<TacticalPlan>
): TacticalPlan {
  const cur = state.factions[faction].tacticalPlan;
  const updated: TacticalPlan = {
    ...cur,
    ...patch,
    retreatHpThreshold:
      patch.retreatHpThreshold !== undefined
        ? Math.max(0, Math.min(0.6, patch.retreatHpThreshold))
        : cur.retreatHpThreshold,
  };
  state.factions[faction].tacticalPlan = updated;
  logEvent(state, faction, 'TACTICS_UPDATED', `${faction}: posture=${updated.posture}, range=${updated.engagementRange}`);
  return updated;
}

export function orderHarvester(state: GameState, faction: FactionId): boolean {
  const econ = state.factions[faction];
  const count = state.harvesters.filter((h) => h.faction === faction && h.hp > 0).length;
  if (count >= 8) return false;
  const cost: ResourceCost = { metal: 50, components: 0, crystals: 0 };
  if (!canAfford(econ, cost)) return false;
  const hq = state.buildings.find((b) => b.faction === faction && b.type === 'hq' && b.hp > 0);
  if (!hq) return false;
  spendResources(econ, cost);
  spawnHarvester(
    state.harvesters,
    faction,
    hq.x + (faction === 'player' ? 3 : -3),
    hq.y + (faction === 'player' ? 3 : -3)
  );
  return true;
}

export function orderBuilding(
  state: GameState,
  faction: FactionId,
  type: BuildingType,
  zone: PadZone = 'base',
  desiredBuilders: 1 | 2 = 1
): { ok: boolean; reason?: string; buildingId?: string } {
  if (type === 'hq') return { ok: false, reason: 'HQ cannot be constructed' };
  if (
    faction === 'player' &&
    !state.config.unlockedBuildings.includes(type)
  ) {
    return { ok: false, reason: 'BUILDING_LOCKED' };
  }
  if (type === 'artillery_turret' && state.config.requireLabForTier2) {
    const hasLab = state.buildings.some(
      (b) => b.faction === faction && !b.isScaffold && b.hp > 0 && b.type === 'laboratory'
    );
    if (!hasLab) return { ok: false, reason: 'REQUIRES_LAB' };
  }

  const activeScaffolds = state.buildings.filter(
    (b) => b.faction === faction && b.isScaffold && b.hp > 0
  );
  if (activeScaffolds.length >= 2) {
    return { ok: false, reason: 'MAX_TWO_SCAFFOLDS' };
  }

  const def = BUILDING_CATALOG[type];
  const econ = state.factions[faction];
  if (!canAfford(econ, def.cost)) {
    return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
  }

  // Pick free pad matching faction & zone (fallback to any free pad of that faction)
  const candidatePads = state.pads.filter(
    (p) => p.factionHint === faction && p.occupiedById === null
  );
  if (candidatePads.length === 0) {
    return { ok: false, reason: 'NO_FREE_PAD' };
  }
  const exactZonePads = candidatePads.filter((p) => p.zone === zone);
  const pad = exactZonePads.length > 0 ? exactZonePads[0] : candidatePads[0];

  spendResources(econ, def.cost);

  if (!state.config.builderConstructionEnabled) {
    const b = spawnBuildingImmediate(
      state.buildings,
      state.pads,
      faction,
      type,
      { x: pad.x, y: pad.y },
      pad.id,
      econ.currentBlueprint
    );
    logEvent(state, faction, 'BUILDING_BUILT', `${faction} built ${type}`);
    return { ok: true, buildingId: b.id };
  }

  const scaffold: BuildingEntity = {
    id: uid('bldg'),
    faction,
    type,
    padId: pad.id,
    x: pad.x,
    y: pad.y,
    radius: def.radius,
    hp: Math.round(def.maxHp * 0.35),
    maxHp: def.maxHp,
    isScaffold: true,
    buildProgress: 0,
    buildTimeSec: def.buildTimeSec,
    desiredBuilders,
    assignedBuilderIds: [],
    costPaid: { ...def.cost },
    fireCooldown: 0,
    batchProgress: 0,
    batchAssembledCount: 0,
    batchUnitPaid: false,
    batchTargetCount: econ.batchSize,
    activeBlueprint: { ...econ.currentBlueprint },
  };
  pad.occupiedById = scaffold.id;
  state.buildings.push(scaffold);
  logEvent(state, faction, 'SCAFFOLD_STARTED', `${faction} started scaffold ${type} (${zone})`);
  return { ok: true, buildingId: scaffold.id };
}

export function setScaffoldBuilders(
  state: GameState,
  faction: FactionId,
  buildingId: string,
  builders: 1 | 2
): boolean {
  const b = state.buildings.find(
    (x) => x.id === buildingId && x.faction === faction && x.isScaffold && x.hp > 0
  );
  if (!b) return false;
  b.desiredBuilders = builders;
  return true;
}

export function cancelScaffold(
  state: GameState,
  faction: FactionId,
  buildingId: string
): boolean {
  const idx = state.buildings.findIndex(
    (x) => x.id === buildingId && x.faction === faction && x.isScaffold && x.hp > 0
  );
  if (idx === -1) return false;
  const b = state.buildings[idx];
  const econ = state.factions[faction];
  // Refund 75% of cost
  econ.metal += Math.round(b.costPaid.metal * 0.75);
  econ.components += Math.round(b.costPaid.components * 0.75);
  econ.crystals += Math.round(b.costPaid.crystals * 0.75);

  if (b.padId) {
    const pad = state.pads.find((p) => p.id === b.padId);
    if (pad) pad.occupiedById = null;
  }
  for (const h of state.harvesters) {
    if (h.targetId === b.id && h.task === 'build') {
      h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
      h.targetId = null;
    }
  }
  state.buildings.splice(idx, 1);
  return true;
}

function moveAgentToward(
  state: GameState,
  agent: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    facing: number;
    path: Array<{ x: number; y: number }>;
    pathRefreshTimer: number;
    stuckTimer: number;
    lastX: number;
    lastY: number;
  },
  goalX: number,
  goalY: number,
  baseSpeed: number,
  clearance: number,
  swampMult: number,
  useFlowField: boolean,
  dt: number
): void {
  const distGoal = Math.hypot(goalX - agent.x, goalY - agent.y);
  if (distGoal < 0.4) {
    agent.vx = 0;
    agent.vy = 0;
    return;
  }

  const terrain = getTerrainAt(state.map, agent.x, agent.y);
  const effSpeed = baseSpeed * (terrain === 'swamp' ? swampMult : 1.0);

  let moveDirX = 0;
  let moveDirY = 0;

  if (isDirectPathClear(state.map, agent.x, agent.y, goalX, goalY, clearance)) {
    agent.path = [];
    moveDirX = (goalX - agent.x) / distGoal;
    moveDirY = (goalY - agent.y) / distGoal;
  } else if (useFlowField) {
    const flow = flowCache.getFlowVector(
      state.map,
      goalX,
      goalY,
      clearance,
      swampMult,
      agent.x,
      agent.y
    );
    if (flow) {
      moveDirX = flow.x;
      moveDirY = flow.y;
    }
  }

  if (moveDirX === 0 && moveDirY === 0) {
    agent.pathRefreshTimer -= dt;
    if (agent.path.length === 0 || agent.pathRefreshTimer <= 0 || agent.stuckTimer > 0.8) {
      agent.path = findPathAStar(
        state.map,
        agent.x,
        agent.y,
        goalX,
        goalY,
        clearance,
        swampMult
      );
      agent.pathRefreshTimer = 1.4;
      agent.stuckTimer = 0;
    }
    while (agent.path.length > 0) {
      const wp = agent.path[0];
      if (Math.hypot(wp.x - agent.x, wp.y - agent.y) < 0.85 && agent.path.length > 1) {
        agent.path.shift();
      } else {
        break;
      }
    }
    const target = agent.path[0] ?? { x: goalX, y: goalY };
    const d = Math.hypot(target.x - agent.x, target.y - agent.y) || 1;
    moveDirX = (target.x - agent.x) / d;
    moveDirY = (target.y - agent.y) / d;
  }

  const nextX = agent.x + moveDirX * effSpeed * dt;
  const nextY = agent.y + moveDirY * effSpeed * dt;
  const gx = Math.floor(nextX);
  const gy = Math.floor(nextY);

  if (isCellWalkable(state.map, gx, gy, clearance)) {
    agent.x = Math.max(1.2, Math.min(MAP_WIDTH - 1.2, nextX));
    agent.y = Math.max(1.2, Math.min(MAP_HEIGHT - 1.2, nextY));
    agent.vx = moveDirX * effSpeed;
    agent.vy = moveDirY * effSpeed;
  } else {
    // Slide along open axis respecting chassis clearance
    if (isCellWalkable(state.map, Math.floor(nextX), Math.floor(agent.y), clearance)) {
      agent.x = nextX;
    } else if (isCellWalkable(state.map, Math.floor(agent.x), Math.floor(nextY), clearance)) {
      agent.y = nextY;
    }
    agent.stuckTimer += dt * 2;
  }

  if (Math.hypot(agent.x - agent.lastX, agent.y - agent.lastY) < effSpeed * dt * 0.2) {
    agent.stuckTimer += dt;
  } else {
    agent.stuckTimer = Math.max(0, agent.stuckTimer - dt);
  }
  agent.lastX = agent.x;
  agent.lastY = agent.y;

  if (Math.abs(moveDirX) > 0.01 || Math.abs(moveDirY) > 0.01) {
    agent.facing = Math.atan2(moveDirY, moveDirX);
  }
}

function getLaneWaypoint(faction: FactionId, lane: LaneId): { x: number; y: number } {
  if (lane === 'north') return faction === 'player' ? { x: 46, y: 15 } : { x: 46, y: 15 };
  if (lane === 'south') return faction === 'player' ? { x: 54, y: 45 } : { x: 54, y: 45 };
  return { x: 50, y: 30 };
}

function applyDamageToTarget(
  state: GameState,
  target: CombatUnitEntity | HarvesterEntity | BuildingEntity,
  rawDamage: number,
  armorPierce: number,
  isSplash: boolean,
  attackerX: number,
  attackerY: number
): void {
  if (target.hp <= 0) return;

  let mitigation = 0;
  if ('blueprint' in target) {
    const incomingAngle = Math.atan2(attackerY - target.y, attackerX - target.x);
    let diff = Math.abs(incomingAngle - target.facing);
    while (diff > Math.PI) diff = Math.abs(diff - Math.PI * 2);
    const isFrontHit = diff <= 1.15; // ~66 deg front arc
    const baseArmor = isFrontHit ? target.stats.frontArmorPct : target.stats.armorPct;
    mitigation = baseArmor * (1 - armorPierce);
    if (isSplash) {
      mitigation = Math.min(0.75, mitigation + target.stats.explosiveResistPct * 0.5);
    }
    target.outOfCombatTimer = 0;
  } else if ('carryCap' in target) {
    // Harvester shot at: if building, retreats to HQ and pauses scaffold!
    mitigation = 0.05;
    if (target.task === 'build' || target.hp < target.maxHp * 0.7) {
      target.task = 'flee';
      target.fleeTimer = 4.5;
      target.targetId = null;
    }
  } else {
    mitigation = target.isScaffold ? 0 : 0.15;
  }

  const finalDmg = Math.max(1, rawDamage * (1 - Math.max(0, Math.min(0.8, mitigation))));
  target.hp -= finalDmg;

  if (target.hp <= 0) {
    target.hp = 0;
    state.effects.push({
      id: uid('fx'),
      kind: 'explosion',
      x: target.x,
      y: target.y,
      radius: 'type' in target ? 2.6 : 1.5,
      color: '#ff8b2b',
      ttl: 0.45,
      maxTtl: 0.45,
    });

    if ('blueprint' in target) {
      state.factions[target.faction].unitsLost++;
      const scrapMetal = Math.round(target.stats.cost.metal * 0.32);
      if (scrapMetal >= 10) {
        state.wreckage.push({
          id: uid('wreck'),
          x: target.x,
          y: target.y,
          metal: scrapMetal,
          ttl: 75,
        });
      }
    } else if ('type' in target) {
      if (target.padId) {
        const pad = state.pads.find((p) => p.id === target.padId);
        if (pad) pad.occupiedById = null;
      }
      if (target.type === 'hq') {
        state.winner = target.faction === 'player' ? 'enemy' : 'player';
        logEvent(state, 'system', 'MATCH_OVER', `Winner: ${state.winner}`);
      }
    }
  }
}

export function stepSimulation(state: GameState, dt = 0.05): void {
  if (state.paused || state.winner) return;

  state.tick++;
  state.timeSec += dt;

  // 1. Economy, Power & Repairs
  for (const faction of ['player', 'enemy'] as FactionId[]) {
    const econ = state.factions[faction];
    let supply = 0;
    let demand = 0;

    for (const b of state.buildings) {
      if (b.faction !== faction || b.hp <= 0 || b.isScaffold) continue;
      const def = BUILDING_CATALOG[b.type];
      supply += def.powerSupply;

      if (b.type === 'repair_dock') {
        // Consumes 60 kW while actively repairing damaged friendly units
        const repairingAny = state.units.some(
          (u) =>
            u.faction === faction &&
            u.hp > 0 &&
            u.hp < u.maxHp &&
            Math.hypot(u.x - b.x, u.y - b.y) <= (def.repairRadius || 6.5)
        );
        if (repairingAny) demand += def.powerDemand;
      } else {
        demand += def.powerDemand;
      }
    }

    const wantSynthesize = econ.metal > 95 && econ.components < econ.metal * 0.7 + 120;
    if (wantSynthesize) demand += 20;

    econ.powerSupply = supply;
    econ.powerDemand = demand;
    econ.powerEfficiency =
      demand <= supply ? 1.0 : Number(Math.max(0.22, supply / Math.max(1, demand)).toFixed(2));

    if (wantSynthesize) {
      const throughput = Math.min(24, 7.5 + Math.max(0, econ.metal - 120) * 0.035);
      const metalConverted = Math.min(econ.metal - 60, throughput * econ.powerEfficiency * dt);
      if (metalConverted > 0) {
        econ.metal -= metalConverted;
        econ.components += metalConverted * 0.72;
      }
    }

    // Emergency free harvester from HQ when 0 remain
    const livingHarvesters = state.harvesters.filter(
      (h) => h.faction === faction && h.hp > 0
    ).length;
    const hq = state.buildings.find(
      (b) => b.faction === faction && b.type === 'hq' && b.hp > 0
    );
    if (livingHarvesters === 0 && hq) {
      econ.emergencyHarvesterTimer += dt;
      if (econ.emergencyHarvesterTimer >= 6.0) {
        econ.emergencyHarvesterTimer = 0;
        spawnHarvester(
          state.harvesters,
          faction,
          hq.x + (faction === 'player' ? 2.5 : -2.5),
          hq.y + (faction === 'player' ? 2.5 : -2.5)
        );
        logEvent(state, faction, 'FREE_HARVESTER', `${faction}: emergency harvester deployed`);
      }
    } else {
      econ.emergencyHarvesterTimer = 0;
    }

    // Assign builders to active scaffolds
    const scaffolds = state.buildings.filter(
      (b) => b.faction === faction && b.isScaffold && b.hp > 0
    );
    for (const sc of scaffolds) {
      sc.assignedBuilderIds = sc.assignedBuilderIds.filter((id) => {
        const h = state.harvesters.find((x) => x.id === id && x.hp > 0);
        return Boolean(h && h.task === 'build' && h.targetId === sc.id);
      });
      while (sc.assignedBuilderIds.length < sc.desiredBuilders) {
        const available = state.harvesters
          .filter(
            (h) =>
              h.faction === faction &&
              h.hp > 0 &&
              h.task !== 'build' &&
              h.task !== 'flee'
          )
          .sort((a, b) => {
            const scoreA = a.carryAmount * 1.5 + Math.hypot(a.x - sc.x, a.y - sc.y);
            const scoreB = b.carryAmount * 1.5 + Math.hypot(b.x - sc.x, b.y - sc.y);
            return scoreA - scoreB;
          });
        if (available.length === 0) break;
        const chosen = available[0];
        chosen.task = 'build';
        chosen.targetId = sc.id;
        chosen.path = [];
        sc.assignedBuilderIds.push(chosen.id);
      }

      // Advance scaffold construction ONLY while workers stand adjacent
      let activeWorkersAtSite = 0;
      for (const hid of sc.assignedBuilderIds) {
        const h = state.harvesters.find((x) => x.id === hid && x.hp > 0);
        if (h && Math.hypot(h.x - sc.x, h.y - sc.y) <= sc.radius + 1.8) {
          activeWorkersAtSite++;
          if (state.tick % 8 === 0) {
            state.effects.push({
              id: uid('fx'),
              kind: 'weld',
              x: sc.x + (Math.random() - 0.5) * 1.2,
              y: sc.y + (Math.random() - 0.5) * 1.2,
              radius: 0.6,
              color: '#5ce1e6',
              ttl: 0.25,
              maxTtl: 0.25,
            });
          }
        }
      }
      if (activeWorkersAtSite > 0) {
        const speedMult = activeWorkersAtSite >= 2 ? 1.6 : 1.0;
        const prevProg = sc.buildProgress;
        sc.buildProgress = Math.min(sc.buildTimeSec, sc.buildProgress + dt * speedMult);
        const hpGain = ((sc.buildProgress - prevProg) / sc.buildTimeSec) * (sc.maxHp * 0.65);
        sc.hp = Math.min(sc.maxHp, sc.hp + hpGain);

        if (sc.buildProgress >= sc.buildTimeSec) {
          sc.isScaffold = false;
          sc.hp = Math.min(sc.maxHp, Math.max(sc.hp, sc.maxHp * 0.9));
          for (const hid of sc.assignedBuilderIds) {
            const h = state.harvesters.find((x) => x.id === hid && x.hp > 0);
            if (h) {
              h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
              h.targetId = null;
            }
          }
          sc.assignedBuilderIds = [];
          logEvent(state, faction, 'BUILDING_COMPLETED', `${faction} finished ${sc.type}`);
        }
      }
    }
  }

  // 2. Harvesters update
  for (const faction of ['player', 'enemy'] as FactionId[]) {
    const econ = state.factions[faction];
    const factionHarvs = state.harvesters.filter((h) => h.faction === faction && h.hp > 0);
    const wantCrystals =
      state.config.crystalsEnabled &&
      econ.crystals < econ.crystalReserve &&
      state.resources.some((r) => r.kind === 'crystal' && r.amount > 0);

    let crystalGatherers = factionHarvs.filter((h) => h.task === 'gather_crystal').length;
    const desiredCrystalGatherers = wantCrystals ? Math.max(1, Math.floor(factionHarvs.length / 2)) : 0;

    for (const h of factionHarvs) {
      const hq = state.buildings.find(
        (b) => b.faction === faction && !b.isScaffold && b.hp > 0 && b.type === 'hq'
      );
      if (!hq) continue;

      if (h.task === 'flee') {
        h.fleeTimer -= dt;
        moveAgentToward(state, h, hq.x, hq.y, 4.6, 1, 0.5, true, dt);
        if (h.fleeTimer <= 0 || Math.hypot(h.x - hq.x, h.y - hq.y) < 4.5) {
          h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
        }
        continue;
      }

      if (h.task === 'build') {
        const sc = state.buildings.find(
          (b) => b.id === h.targetId && b.isScaffold && b.hp > 0
        );
        if (!sc) {
          h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
          h.targetId = null;
        } else {
          const d = Math.hypot(sc.x - h.x, sc.y - h.y);
          if (d > sc.radius + 1.3) {
            moveAgentToward(state, h, sc.x, sc.y, 4.3, 1, 0.5, false, dt);
          } else {
            h.facing = Math.atan2(sc.y - h.y, sc.x - h.x);
          }
          continue;
        }
      }

      if (h.task === 'return') {
        // Find nearest completed HQ or Forward Depot
        const dropoffs = state.buildings.filter(
          (b) =>
            b.faction === faction &&
            !b.isScaffold &&
            b.hp > 0 &&
            (b.type === 'hq' || b.type === 'forward_depot')
        );
        dropoffs.sort(
          (a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y)
        );
        const drop = dropoffs[0] ?? hq;
        if (Math.hypot(drop.x - h.x, drop.y - h.y) <= drop.radius + 1.6) {
          if (h.carryKind === 'crystal') {
            econ.crystals += h.carryAmount;
          } else {
            const gained = h.carryAmount * econ.incomeMultiplier;
            econ.metal += gained;
            econ.totalMetalGathered += gained;
          }
          h.carryAmount = 0;
          h.targetId = null;
          if (crystalGatherers < desiredCrystalGatherers) {
            h.task = 'gather_crystal';
            crystalGatherers++;
          } else {
            h.task = 'gather_metal';
          }
        } else {
          moveAgentToward(state, h, drop.x, drop.y, 4.2, 1, 0.5, true, dt);
        }
        continue;
      }

      // Switch idle metal gatherer to crystals if reserve requires it
      if (
        h.task === 'gather_metal' &&
        h.carryAmount === 0 &&
        crystalGatherers < desiredCrystalGatherers
      ) {
        h.task = 'gather_crystal';
        h.targetId = null;
        crystalGatherers++;
      }

      // Check nearby battlefield wreckage for opportunistic scrap salvage
      if (h.task === 'gather_metal' && h.carryAmount === 0 && !h.targetId) {
        const nearWreck = state.wreckage
          .filter((w) => w.metal > 0 && Math.hypot(w.x - hq.x, w.y - hq.y) < 42)
          .sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0];
        if (nearWreck && Math.hypot(nearWreck.x - h.x, nearWreck.y - h.y) < 22) {
          h.task = 'gather_wreck';
          h.targetId = nearWreck.id;
        }
      }

      if (h.task === 'gather_wreck') {
        const wr = state.wreckage.find((w) => w.id === h.targetId && w.metal > 0);
        if (!wr) {
          h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
          h.targetId = null;
        } else if (Math.hypot(wr.x - h.x, wr.y - h.y) <= 1.8) {
          h.carryKind = 'metal';
          h.carryCap = 35;
          const take = Math.min(wr.metal, 18 * dt, h.carryCap - h.carryAmount);
          wr.metal -= take;
          h.carryAmount += take;
          if (h.carryAmount >= h.carryCap - 0.1 || wr.metal <= 0.1) {
            h.task = 'return';
            h.targetId = null;
          }
        } else {
          moveAgentToward(state, h, wr.x, wr.y, 4.4, 1, 0.5, false, dt);
        }
        continue;
      }

      // Gather from resource deposit (metal or crystal)
      const desiredKind = h.task === 'gather_crystal' ? 'crystal' : 'metal';
      let node = state.resources.find(
        (r) => r.id === h.targetId && r.kind === desiredKind && r.amount > 0
      );
      if (!node) {
        const candidates = state.resources
          .filter((r) => r.kind === desiredKind && r.amount > 0)
          .sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y));
        node = candidates[0];
        if (!node) {
          h.task = h.carryAmount > 0 ? 'return' : 'gather_metal';
          h.targetId = null;
          continue;
        }
        h.targetId = node.id;
      }

      if (Math.hypot(node.x - h.x, node.y - h.y) <= 2.4) {
        h.carryKind = desiredKind;
        h.carryCap = desiredKind === 'crystal' ? 25 : 35;
        const rate = desiredKind === 'crystal' ? 7.0 : 14.0; // crystals 2x slower, 25/trip!
        const take = Math.min(node.amount, rate * dt, h.carryCap - h.carryAmount);
        node.amount -= take;
        h.carryAmount += take;
        if (h.carryAmount >= h.carryCap - 0.1 || node.amount <= 0.1) {
          h.task = 'return';
        }
      } else {
        moveAgentToward(state, h, node.x, node.y, 4.3, 1, 0.5, true, dt);
      }
    }
  }

  // 3. Buildings: Factory batch production, Repair Docks/HQ healing, Turrets & Artillery Turrets
  for (const b of state.buildings) {
    if (b.hp <= 0 || b.isScaffold) continue;
    const econ = state.factions[b.faction];
    const def = BUILDING_CATALOG[b.type];

    // Repair radius (HQ & Repair Dock)
    if (def.repairPerSec && def.repairRadius) {
      const rate = def.repairPerSec * econ.powerEfficiency * dt;
      for (const u of state.units) {
        if (u.faction === b.faction && u.hp > 0 && u.hp < u.maxHp) {
          if (Math.hypot(u.x - b.x, u.y - b.y) <= def.repairRadius) {
            u.hp = Math.min(u.maxHp, u.hp + rate);
            if (state.tick % 14 === 0) {
              state.effects.push({
                id: uid('fx'),
                kind: 'heal',
                x: u.x,
                y: u.y,
                radius: 0.9,
                color: '#48ff9b',
                ttl: 0.35,
                maxTtl: 0.35,
              });
            }
          }
        }
      }
    }

    // Defensive Turret & Artillery Turret firing
    if (def.attackRange && def.attackDamage && def.attackInterval) {
      b.fireCooldown = Math.max(0, b.fireCooldown - dt * econ.powerEfficiency);
      if (b.fireCooldown <= 0) {
        const opp: FactionId = b.faction === 'player' ? 'enemy' : 'player';
        const minR = def.indirectFire ? 6.5 : 0;
        let bestTarget: CombatUnitEntity | HarvesterEntity | null = null;
        let bestDist = Infinity;

        for (const u of state.units) {
          if (u.faction !== opp || u.hp <= 0) continue;
          const d = Math.hypot(u.x - b.x, u.y - b.y);
          if (d < minR || d > def.attackRange) continue;
          if (!isPointVisibleToFaction(state, b.faction, u.x, u.y)) continue;
          if (!def.indirectFire && !hasLineOfSight(state.map, b.x, b.y, u.x, u.y)) continue;
          if (d < bestDist) {
            bestDist = d;
            bestTarget = u;
          }
        }
        if (!bestTarget) {
          for (const h of state.harvesters) {
            if (h.faction !== opp || h.hp <= 0) continue;
            const d = Math.hypot(h.x - b.x, h.y - b.y);
            if (d < minR || d > def.attackRange) continue;
            if (!isPointVisibleToFaction(state, b.faction, h.x, h.y)) continue;
            if (!def.indirectFire && !hasLineOfSight(state.map, b.x, b.y, h.x, h.y)) continue;
            if (d < bestDist) {
              bestDist = d;
              bestTarget = h;
            }
          }
        }

        if (bestTarget) {
          b.fireCooldown = def.attackInterval;
          state.projectiles.push({
            id: uid('proj'),
            faction: b.faction,
            weapon: def.indirectFire ? 'artillery_turret_gun' : 'turret_gun',
            x: b.x,
            y: b.y,
            startX: b.x,
            startY: b.y,
            targetX: bestTarget.x,
            targetY: bestTarget.y,
            targetId: bestTarget.id,
            speed: def.indirectFire ? 15 : 28,
            progress: 0,
            damage: def.attackDamage,
            armorPierce: def.indirectFire ? 0.25 : 0.18,
            splashRadius: def.splashRadius || 0,
            indirect: Boolean(def.indirectFire),
            isBeam: false,
            ttl: 3.5,
          });
        }
      }
    }

    // Factory Batch Production (pay per unit inside batch bay, roll out entire batch together!)
    if (b.type === 'factory') {
      const popCount = state.units.filter((u) => u.faction === b.faction && u.hp > 0).length;
      if (popCount >= 48) continue;

      if (b.batchAssembledCount === 0 && !b.batchUnitPaid && b.batchProgress === 0) {
        // Lock current faction blueprint & batch size at start of new batch
        b.activeBlueprint = { ...econ.currentBlueprint };
        b.batchTargetCount = econ.batchSize;
      }

      const valCtx = getValidationContextForFaction(state, b.faction);
      const bpStats = computeBlueprintStats(b.activeBlueprint, valCtx);
      const unitTime = Math.max(1.5, bpStats.buildTimeSec * 0.78);

      if (!b.batchUnitPaid) {
        if (!canAfford(econ, bpStats.cost)) continue;
        spendResources(econ, bpStats.cost);
        b.batchUnitPaid = true;
      }

      b.batchProgress += dt * econ.powerEfficiency;
      const singleDoneTime = (b.batchAssembledCount + 1) * unitTime;
      if (b.batchProgress >= singleDoneTime) {
        b.batchAssembledCount++;
        b.batchUnitPaid = false;

        if (b.batchAssembledCount >= b.batchTargetCount) {
          const count = b.batchAssembledCount;
          b.batchAssembledCount = 0;
          b.batchProgress = 0;
          const rampDir = b.faction === 'player' ? 1 : -1;
          for (let i = 0; i < count; i++) {
            const offsetSide = (i - (count - 1) / 2) * 1.8;
            const sx = b.x + rampDir * 3.5 + offsetSide * 0.45;
            const sy = b.y - rampDir * 1.5 + offsetSide;
            spawnCombatUnit(state, b.faction, b.activeBlueprint, sx, sy, false);
            econ.unitsProduced++;
          }
          logEvent(
            state,
            b.faction,
            'BATCH_RELEASED',
            `${b.faction} rolled out batch of ${count} (${b.activeBlueprint.chassis}/${b.activeBlueprint.weapon})`
          );
        }
      }
    }
  }

  // 4. Combat Units: Tactical AI, Kiting, Formations, Heat, Stability & Firing
  for (const u of state.units) {
    if (u.hp <= 0) continue;
    const opp: FactionId = u.faction === 'player' ? 'enemy' : 'player';
    const plan = state.factions[u.faction].tacticalPlan;

    // Heat dissipation & self-repair
    u.heat = Math.max(0, u.heat - u.stats.coolingPerSec * dt);
    if (u.overheatedTimer > 0) {
      u.overheatedTimer = Math.max(0, u.overheatedTimer - dt);
    }
    u.fireCooldown = Math.max(0, u.fireCooldown - dt);
    u.outOfCombatTimer += dt;
    if (u.stats.selfRepairPerSec > 0 && u.outOfCombatTimer >= 3.5 && u.hp < u.maxHp) {
      u.hp = Math.min(u.maxHp, u.hp + u.stats.selfRepairPerSec * dt);
    }

    // Check retreat threshold
    if (!u.isGarrison) {
      if (plan.posture === 'retreat') {
        u.retreating = true;
      } else if (plan.retreatHpThreshold > 0 && u.hp / u.maxHp <= plan.retreatHpThreshold) {
        u.retreating = true;
      } else if (u.retreating && u.hp / u.maxHp >= 0.85) {
        u.retreating = false;
      }
    }

    if (u.retreating) {
      const repairPoints = state.buildings.filter(
        (b) =>
          b.faction === u.faction &&
          !b.isScaffold &&
          b.hp > 0 &&
          (b.type === 'repair_dock' || b.type === 'hq')
      );
      repairPoints.sort((a, b) => {
        // Prefer repair dock over HQ
        const bonusA = a.type === 'repair_dock' ? -8 : 0;
        const bonusB = b.type === 'repair_dock' ? -8 : 0;
        return (
          Math.hypot(a.x - u.x, a.y - u.y) + bonusA - (Math.hypot(b.x - u.x, b.y - u.y) + bonusB)
        );
      });
      const dest = repairPoints[0];
      if (dest && Math.hypot(dest.x - u.x, dest.y - u.y) > 4.2) {
        moveAgentToward(
          state,
          u,
          dest.x,
          dest.y,
          u.stats.speed,
          u.stats.clearance,
          u.stats.swampSpeedMult,
          true,
          dt
        );
        if (u.stats.mustStopToFire) u.deployTimer = u.stats.deployTime;
        continue;
      }
    }

    // Target acquisition according to visibility, LOS, and tactical targetPriority
    let bestTarget: CombatUnitEntity | HarvesterEntity | BuildingEntity | null = null;
    let bestScore = Infinity;
    const searchRadius = Math.max(u.stats.range + 8, u.stats.visionRadius);

    const scoreCandidate = (
      cand: CombatUnitEntity | HarvesterEntity | BuildingEntity,
      kind: 'unit' | 'harv' | 'bldg'
    ) => {
      const d = Math.hypot(cand.x - u.x, cand.y - u.y);
      if (d > searchRadius) return;
      if (!isPointVisibleToFaction(state, u.faction, cand.x, cand.y)) return;
      if (u.stats.indirectFire && d < u.stats.minRange) return;

      const inFireRange = d <= u.stats.range;
      const canShootNow =
        inFireRange &&
        (u.stats.indirectFire || hasLineOfSight(state.map, u.x, u.y, cand.x, cand.y));

      let score = d;
      if (canShootNow) score -= 12;

      if (plan.targetPriority === 'weakest') {
        score += (cand.hp / cand.maxHp) * 10;
      } else if (plan.targetPriority === 'heavy_first' && kind === 'unit') {
        const cu = cand as CombatUnitEntity;
        if (cu.blueprint.chassis === 'heavy') score -= 10;
        else if (cu.blueprint.chassis === 'medium') score -= 4;
      } else if (plan.targetPriority === 'harvesters' && kind === 'harv') {
        score -= 14;
      } else if (plan.targetPriority === 'buildings' && kind === 'bldg') {
        score -= 12;
      }

      if (kind === 'bldg' && plan.targetPriority !== 'buildings') score += 7;
      if (kind === 'harv' && plan.targetPriority !== 'harvesters' && plan.posture !== 'harass') {
        score += 5;
      }

      // Escort / harvester defense boost
      if (plan.protectHarvesters && kind === 'unit') {
        const threatensWorker = state.harvesters.some(
          (h) => h.faction === u.faction && h.hp > 0 && Math.hypot(h.x - cand.x, h.y - cand.y) < 11
        );
        if (threatensWorker) score -= 18;
      }

      if (score < bestScore) {
        bestScore = score;
        bestTarget = cand;
      }
    };

    for (const eu of state.units) {
      if (eu.faction === opp && eu.hp > 0) scoreCandidate(eu, 'unit');
    }
    for (const eh of state.harvesters) {
      if (eh.faction === opp && eh.hp > 0) scoreCandidate(eh, 'harv');
    }
    for (const eb of state.buildings) {
      if (eb.faction === opp && eb.hp > 0) scoreCandidate(eb, 'bldg');
    }

    let movedThisTick = false;

    if (bestTarget) {
      const target = bestTarget as CombatUnitEntity | HarvesterEntity | BuildingEntity;
      const dist = Math.hypot(target.x - u.x, target.y - u.y);
      u.turretAngle = Math.atan2(target.y - u.y, target.x - u.x);

      const hasShotLOS =
        u.stats.indirectFire || hasLineOfSight(state.map, u.x, u.y, target.x, target.y);

      const desiredDist =
        plan.engagementRange === 'close'
          ? Math.max(3.5, u.stats.range * 0.55)
          : plan.engagementRange === 'max_kite'
            ? u.stats.range * 0.92
            : u.stats.range * 0.82;

      if (u.isGarrison && Math.hypot(u.x - u.homeX, u.y - u.homeY) > 18) {
        // Garrison stays near HQ
        moveAgentToward(
          state,
          u,
          u.homeX,
          u.homeY,
          u.stats.speed,
          u.stats.clearance,
          u.stats.swampSpeedMult,
          false,
          dt
        );
        movedThisTick = true;
      } else if (dist > u.stats.range || !hasShotLOS) {
        moveAgentToward(
          state,
          u,
          target.x,
          target.y,
          u.stats.speed,
          u.stats.clearance,
          u.stats.swampSpeedMult,
          false,
          dt
        );
        movedThisTick = true;
      } else if (
        (plan.engagementRange === 'max_kite' || u.stats.indirectFire) &&
        dist < Math.max(u.stats.minRange + 1.5, desiredDist * 0.62) &&
        u.fireCooldown > 0.25
      ) {
        // Kite backward away from closing enemy
        const awayX = u.x - ((target.x - u.x) / Math.max(0.5, dist)) * 5;
        const awayY = u.y - ((target.y - u.y) / Math.max(0.5, dist)) * 5;
        moveAgentToward(
          state,
          u,
          awayX,
          awayY,
          u.stats.speed * 0.85,
          u.stats.clearance,
          u.stats.swampSpeedMult,
          false,
          dt
        );
        movedThisTick = true;
      }

      if (movedThisTick) {
        if (u.stats.mustStopToFire) {
          u.deployTimer = u.stats.deployTime;
        }
      } else {
        u.vx = 0;
        u.vy = 0;
        u.deployTimer = Math.max(0, u.deployTimer - dt);
      }

      // Attempt to fire
      if (
        !movedThisTick &&
        dist <= u.stats.range &&
        dist >= u.stats.minRange &&
        hasShotLOS &&
        u.deployTimer <= 0 &&
        u.fireCooldown <= 0 &&
        u.overheatedTimer <= 0
      ) {
        u.fireCooldown = u.stats.fireInterval;
        u.heat += u.stats.heatPerSec * u.stats.fireInterval;
        if (u.heat >= 100) {
          u.heat = 85;
          u.overheatedTimer = 1.65;
          state.effects.push({
            id: uid('fx'),
            kind: 'overheat',
            x: u.x,
            y: u.y,
            radius: 1.1,
            color: '#ff6622',
            ttl: 0.6,
            maxTtl: 0.6,
          });
        }

        const isBeam = u.blueprint.weapon === 'laser_beam';
        state.projectiles.push({
          id: uid('proj'),
          faction: u.faction,
          weapon: u.blueprint.weapon,
          x: u.x,
          y: u.y,
          startX: u.x,
          startY: u.y,
          targetX: target.x,
          targetY: target.y,
          targetId: isBeam ? target.id : target.id,
          speed: u.stats.indirectFire ? 14 : isBeam ? 90 : 26,
          progress: 0,
          damage: u.stats.damage,
          armorPierce: u.stats.armorPierce,
          splashRadius: u.stats.splashRadius,
          indirect: u.stats.indirectFire,
          isBeam,
          ttl: 3.5,
        });

        state.effects.push({
          id: uid('fx'),
          kind: 'muzzle',
          x: u.x + Math.cos(u.turretAngle) * 1.1,
          y: u.y + Math.sin(u.turretAngle) * 1.1,
          radius: 0.65,
          color: u.faction === 'player' ? '#5ce1e6' : '#ff7b29',
          ttl: 0.14,
          maxTtl: 0.14,
        });
      }
    } else {
      // No target in sight: execute posture & formation march
      if (u.isGarrison) {
        if (Math.hypot(u.x - u.homeX, u.y - u.homeY) > 2.0) {
          moveAgentToward(
            state,
            u,
            u.homeX,
            u.homeY,
            u.stats.speed,
            u.stats.clearance,
            u.stats.swampSpeedMult,
            false,
            dt
          );
          movedThisTick = true;
        }
      } else {
        const oppHq = state.buildings.find(
          (b) => b.faction === opp && b.type === 'hq' && b.hp > 0
        );
        const ownHq = state.buildings.find(
          (b) => b.faction === u.faction && b.type === 'hq' && b.hp > 0
        );

        let goalX = oppHq ? oppHq.x : 50;
        let goalY = oppHq ? oppHq.y : 30;

        if (plan.posture === 'hold' && ownHq) {
          const dir = u.faction === 'player' ? 1 : -1;
          goalX = ownHq.x + dir * 20;
          goalY = ownHq.y - dir * 10;
        } else if (plan.posture === 'harass') {
          // Flank via northern or southern mid deposits
          const flankLane: LaneId = plan.focusLane === 'center' ? 'north' : plan.focusLane;
          const wp = getLaneWaypoint(u.faction, flankLane);
          if (
            (u.faction === 'player' && u.x < wp.x + 8) ||
            (u.faction === 'enemy' && u.x > wp.x - 8)
          ) {
            goalX = wp.x;
            goalY = wp.y;
          }
        } else {
          // Advance along chosen lane waypoint before converging on enemy HQ
          const wp = getLaneWaypoint(u.faction, plan.focusLane);
          const passedLane =
            u.faction === 'player' ? u.x > wp.x + 6 : u.x < wp.x - 6;
          if (!passedLane && Math.hypot(u.x - wp.x, u.y - wp.y) > 8) {
            goalX = wp.x;
            goalY = wp.y;
          }
        }

        // Use cached FlowField toward shared goal (fast O(1)) + soft lateral formation spread
        moveAgentToward(
          state,
          u,
          goalX,
          goalY,
          u.stats.speed,
          u.stats.clearance,
          u.stats.swampSpeedMult,
          true,
          dt
        );
        const unitSlot = (Number(u.id.split('_')[1] || '0') % 5) - 2;
        if (unitSlot !== 0) {
          const lat = unitSlot * 0.45 * dt;
          const px = -Math.sin(u.facing) * lat;
          const py = Math.cos(u.facing) * lat;
          if (isCellWalkable(state.map, Math.floor(u.x + px), Math.floor(u.y + py), u.stats.clearance)) {
            u.x += px;
            u.y += py;
          }
        }
        u.turretAngle = u.facing;
        movedThisTick = true;
      }

      if (movedThisTick && u.stats.mustStopToFire) {
        u.deployTimer = u.stats.deployTime;
      }
    }
  }

  // Soft unit separation so squads look crisp like mockup.png instead of stacking on one pixel
  const spreadMult = 1.0;
  for (let i = 0; i < state.units.length; i++) {
    const a = state.units[i];
    if (a.hp <= 0) continue;
    const planA = state.factions[a.faction].tacticalPlan;
    const minSep = (planA.formation === 'spread' ? 2.5 : 1.65) * spreadMult;
    for (let j = i + 1; j < state.units.length; j++) {
      const b = state.units[j];
      if (b.hp <= 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < minSep) {
        const push = (minSep - d) * 0.25;
        const nx = (dx / d) * push;
        const ny = (dy / d) * push;
        if (isCellWalkable(state.map, Math.floor(a.x - nx), Math.floor(a.y - ny), 1)) {
          a.x -= nx;
          a.y -= ny;
        }
        if (isCellWalkable(state.map, Math.floor(b.x + nx), Math.floor(b.y + ny), 1)) {
          b.x += nx;
          b.y += ny;
        }
      }
    }
  }

  // 5. Projectiles update
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    p.ttl -= dt;

    // Homing update for direct beams/fast shots on living target
    if (!p.indirect && p.targetId) {
      const liveTarget =
        state.units.find((u) => u.id === p.targetId && u.hp > 0) ||
        state.harvesters.find((h) => h.id === p.targetId && h.hp > 0) ||
        state.buildings.find((b) => b.id === p.targetId && b.hp > 0);
      if (liveTarget) {
        p.targetX = liveTarget.x;
        p.targetY = liveTarget.y;
      }
    }

    const totalDist = Math.max(0.5, Math.hypot(p.targetX - p.startX, p.targetY - p.startY));
    p.progress += (p.speed * dt) / totalDist;
    p.x = p.startX + (p.targetX - p.startX) * Math.min(1, p.progress);
    p.y = p.startY + (p.targetY - p.startY) * Math.min(1, p.progress);

    if (p.progress >= 1 || p.ttl <= 0) {
      const opp: FactionId = p.faction === 'player' ? 'enemy' : 'player';
      if (p.splashRadius > 0.3) {
        const hitR = p.splashRadius;
        for (const u of state.units) {
          if (u.faction === opp && u.hp > 0) {
            const d = Math.hypot(u.x - p.targetX, u.y - p.targetY);
            if (d <= hitR + 0.7) {
              const falloff = d <= 0.8 ? 1.0 : Math.max(0.45, 1 - d / (hitR + 1.2));
              applyDamageToTarget(
                state,
                u,
                p.damage * falloff,
                p.armorPierce,
                true,
                p.startX,
                p.startY
              );
            }
          }
        }
        for (const h of state.harvesters) {
          if (h.faction === opp && h.hp > 0 && Math.hypot(h.x - p.targetX, h.y - p.targetY) <= hitR + 0.6) {
            applyDamageToTarget(state, h, p.damage * 0.75, p.armorPierce, true, p.startX, p.startY);
          }
        }
        for (const b of state.buildings) {
          if (
            b.faction === opp &&
            b.hp > 0 &&
            Math.hypot(b.x - p.targetX, b.y - p.targetY) <= hitR + b.radius
          ) {
            applyDamageToTarget(state, b, p.damage * 0.85, p.armorPierce, true, p.startX, p.startY);
          }
        }
        state.effects.push({
          id: uid('fx'),
          kind: 'explosion',
          x: p.targetX,
          y: p.targetY,
          radius: Math.max(1.0, p.splashRadius * 0.8),
          color: '#ffa938',
          ttl: 0.28,
          maxTtl: 0.28,
        });
      } else if (p.targetId) {
        const directTarget =
          state.units.find((u) => u.id === p.targetId && u.hp > 0) ||
          state.harvesters.find((h) => h.id === p.targetId && h.hp > 0) ||
          state.buildings.find((b) => b.id === p.targetId && b.hp > 0);
        if (directTarget) {
          applyDamageToTarget(
            state,
            directTarget,
            p.damage,
            p.armorPierce,
            false,
            p.startX,
            p.startY
          );
        }
        state.effects.push({
          id: uid('fx'),
          kind: 'spark',
          x: p.targetX,
          y: p.targetY,
          radius: 0.55,
          color: p.faction === 'player' ? '#7cf3ff' : '#ff9147',
          ttl: 0.16,
          maxTtl: 0.16,
        });
      }
      state.projectiles.splice(i, 1);
    }
  }

  // 6. Cleanup dead entities & expire wreckage/effects
  state.units = state.units.filter((u) => u.hp > 0);
  state.harvesters = state.harvesters.filter((h) => h.hp > 0);
  state.buildings = state.buildings.filter((b) => b.hp > 0);
  for (let i = state.wreckage.length - 1; i >= 0; i--) {
    state.wreckage[i].ttl -= dt;
    if (state.wreckage[i].ttl <= 0 || state.wreckage[i].metal <= 0.5) {
      state.wreckage.splice(i, 1);
    }
  }
  for (let i = state.effects.length - 1; i >= 0; i--) {
    state.effects[i].ttl -= dt;
    if (state.effects[i].ttl <= 0) state.effects.splice(i, 1);
  }

  // 7. Update Fog of War & Spotted Intel every 8 ticks (0.4s)
  if (state.tick % 8 === 0) {
    updateFogAndIntel(state);
  }
}

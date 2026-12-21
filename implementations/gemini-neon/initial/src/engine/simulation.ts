import type {
  Building,
  BuildingType,
  BuildPad,
  BuildPadZone,
  CombatRobot,
  ComputedBlueprintStats,
  Faction,
  FactionState,
  FloatingText,
  GameEventLog,
  Particle,
  Projectile,
  ResourceCost,
  ResourceNode,
  RobotBlueprint,
  SimulationConfig,
  TacticalConfig,
  Vec2,
  WorkerUnit,
} from '../types/game.ts';
import {
  BUILDING_CATALOG,
  computeBlueprintStats,
  createDefaultPlayerBlueprint,
  createLightScoutBlueprint,
  WEAPON_CATALOG,
} from './catalog.ts';
import { FogOfWar } from './fog.ts';
import { SeededRNG } from './rng.ts';
import { ENEMY_HQ_POS, MAP_HEIGHT, MAP_WIDTH, PLAYER_HQ_POS, TerrainMap } from './terrain.ts';
import { runRuleAiForFaction } from './ai-opponent.ts';

export const WORKER_COST_METAL = 60;
export const MAX_WORKERS = 8;
export const MAX_CONCURRENT_BUILDS = 2;

export function createDefaultTactics(): TacticalConfig {
  return {
    stance: 'advance',
    formation: 'line',
    targetPriority: 'nearest',
    preferredRange: 'optimal',
    retreatHpRatio: 0.22,
    rallyZone: 'center',
    focusFront: true,
  };
}

export class GameSimulation {
  readonly config: SimulationConfig;
  readonly rng: SeededRNG;
  readonly terrain: TerrainMap;
  readonly fog: FogOfWar;

  time = 0;
  tickCount = 0;
  paused = false;
  speedMultiplier = 1;
  winner: Faction | null = null;

  factions: Record<Faction, FactionState>;
  buildings: Building[] = [];
  workers: WorkerUnit[] = [];
  robots: CombatRobot[] = [];
  projectiles: Projectile[] = [];
  particles: Particle[] = [];
  floatingTexts: FloatingText[] = [];
  events: GameEventLog[] = [];

  private nextId = 1;
  private fogTimer = 0;
  private aiTimer = 0;
  private incomeSampleTimer = 0;
  private recentMetalGain: Record<Faction, number> = { player: 0, enemy: 0 };
  private recentCrystalGain: Record<Faction, number> = { player: 0, enemy: 0 };

  constructor(config: SimulationConfig) {
    this.config = config;
    this.rng = new SeededRNG(config.seed);
    this.terrain = new TerrainMap(config.levelConfig, config.seed);
    this.fog = new FogOfWar();

    const playerStartBp = createDefaultPlayerBlueprint();
    const enemyStartBp =
      config.levelConfig.enemyAllowedChassis.includes('medium') && !config.handicapDisabled
        ? createDefaultPlayerBlueprint()
        : createLightScoutBlueprint('bp-e-mk1');

    this.factions = {
      player: this.createFactionState('player', playerStartBp),
      enemy: this.createFactionState('enemy', enemyStartBp),
    };

    this.setupInitialWorld();
    this.updatePowerAndEconomy(0.05);
    this.fog.update(
      this.terrain,
      this.buildings,
      this.robots,
      this.workers,
      this.config.mode === 'ai_vs_ai' || this.config.mode === 'test_stand',
    );
  }

  private uid(prefix: string): string {
    return `${prefix}-${this.nextId++}`;
  }

  private createFactionState(faction: Faction, bp: RobotBlueprint): FactionState {
    const isTest = this.config.mode === 'test_stand';
    return {
      faction,
      economy: {
        metal: isTest && faction === 'player' ? 1800 : 250,
        components: isTest && faction === 'player' ? 900 : 95,
        crystals: isTest && faction === 'player' ? 300 : 0,
        powerProduced: 0,
        powerDemand: 0,
        powerEfficiency: 1,
        metalIncomePerSec: 0,
        componentsRatePerSec: 0,
        crystalsIncomePerSec: 0,
        crystalReserve: this.config.levelConfig.crystalsEnabled ? 80 : 0,
        freeWorkerTimer: 0,
        unitCap: 45,
      },
      production: {
        activeBlueprint: { ...bp },
        pendingBlueprint: null,
        batchSize: 3,
        autoProduce: true,
      },
      tactics: createDefaultTactics(),
      intel: {
        lastContactTime: null,
        spottedRobots: 0,
        spottedHeavy: 0,
        spottedMedium: 0,
        spottedLight: 0,
        spottedRanged: 0,
        spottedArtillery: 0,
        spottedWorkers: 0,
        spottedDesignSummary: 'unknown',
        radarActive: false,
        exactEnemyCount: null,
        exactEnemyFactoryModel: null,
      },
      lastAiDecisionTime: -999,
      stats: {
        metalHarvested: 0,
        crystalsHarvested: 0,
        robotsBuilt: 0,
        robotsLost: 0,
        enemyDestroyed: 0,
        damageDealt: 0,
      },
    };
  }

  private setupInitialWorld(): void {
    const lv = this.config.levelConfig;
    const handicap = !this.config.handicapDisabled;

    // Spawn HQs
    this.spawnBuildingImmediate('player', 'hq', PLAYER_HQ_POS.x, PLAYER_HQ_POS.y, null, 1.0);
    this.spawnBuildingImmediate(
      'enemy',
      'hq',
      ENEMY_HQ_POS.x,
      ENEMY_HQ_POS.y,
      null,
      handicap ? lv.enemyHqHpMult : 1.0,
    );

    // Spawn starter Power Plant & Factory on base pads 0 & 1
    const pPadPower = this.terrain.buildPads.find((p) => p.id === 'pad-p-0')!;
    const pPadFact = this.terrain.buildPads.find((p) => p.id === 'pad-p-1')!;
    const ePadPower = this.terrain.buildPads.find((p) => p.id === 'pad-e-0')!;
    const ePadFact = this.terrain.buildPads.find((p) => p.id === 'pad-e-1')!;

    this.spawnBuildingImmediate('player', 'power_plant', pPadPower.x, pPadPower.y, pPadPower.id);
    this.spawnBuildingImmediate('player', 'factory', pPadFact.x, pPadFact.y, pPadFact.id);
    this.spawnBuildingImmediate('enemy', 'power_plant', ePadPower.x, ePadPower.y, ePadPower.id);
    this.spawnBuildingImmediate('enemy', 'factory', ePadFact.x, ePadFact.y, ePadFact.id);

    // Enemy late-campaign pre-built structures
    if (handicap && lv.enemyHasArtilleryTurret) {
      const ePadArty = this.terrain.buildPads.find((p) => p.id === 'pad-e-2');
      if (ePadArty && !ePadArty.occupiedByBuildingId) {
        this.spawnBuildingImmediate('enemy', 'artillery_turret', ePadArty.x, ePadArty.y, ePadArty.id);
      }
    }
    if (handicap && lv.enemySecondFactory) {
      const ePadFact2 = this.terrain.buildPads.find((p) => p.id === 'pad-e-3');
      if (ePadFact2 && !ePadFact2.occupiedByBuildingId) {
        this.spawnBuildingImmediate('enemy', 'factory', ePadFact2.x, ePadFact2.y, ePadFact2.id);
      }
    }

    // Spawn 4 workers per faction
    for (let i = 0; i < 4; i++) {
      this.spawnWorker('player', PLAYER_HQ_POS.x + 3.5 + (i % 2) * 1.8, PLAYER_HQ_POS.y - 3 + i * 2);
      this.spawnWorker('enemy', ENEMY_HQ_POS.x - 3.5 - (i % 2) * 1.8, ENEMY_HQ_POS.y - 3 + i * 2);
    }

    // Spawn enemy garrison units on late levels (defend base, never leave to attack)
    if (handicap && lv.enemyGarrisonCount > 0) {
      const garrisonBp: RobotBlueprint = {
        id: 'bp-garrison',
        name: 'Garrison Guard',
        chassis: 'medium',
        armor: 'composite',
        weapon: lv.level >= 7 ? 'long_cannon' : 'autocannon',
        drive: 'standard_drive',
        module: 'none',
      };
      for (let i = 0; i < lv.enemyGarrisonCount; i++) {
        const angle = ((i + 0.5) / lv.enemyGarrisonCount) * Math.PI - Math.PI / 2;
        const gx = ENEMY_HQ_POS.x - 6 - Math.cos(angle) * 3.5;
        const gy = ENEMY_HQ_POS.y + Math.sin(angle) * 7.5;
        this.spawnRobot('enemy', garrisonBp, gx, gy, true);
      }
    }

    // In Test Stand mode, spawn a few sparring target drones in center
    if (this.config.mode === 'test_stand') {
      const dummyBp = createDefaultPlayerBlueprint();
      for (let i = 0; i < 3; i++) {
        this.spawnRobot('enemy', dummyBp, 58 + i * 3, 25 + i * 5, false);
      }
      for (let i = 0; i < 2; i++) {
        this.spawnRobot('player', this.factions.player.production.activeBlueprint, 36, 26 + i * 7, false);
      }
    }

    // Precompute main flow fields
    this.terrain.getOrBuildFlowField(ENEMY_HQ_POS.x, ENEMY_HQ_POS.y, 1);
    this.terrain.getOrBuildFlowField(PLAYER_HQ_POS.x, PLAYER_HQ_POS.y, 1);
  }

  private spawnBuildingImmediate(
    faction: Faction,
    type: BuildingType,
    x: number,
    y: number,
    padId: string | null,
    hpMult = 1.0,
  ): Building {
    const spec = BUILDING_CATALOG[type];
    const maxHp = Math.round(spec.maxHp * hpMult);
    const b: Building = {
      id: this.uid('bld'),
      faction,
      type,
      x,
      y,
      radius: spec.radius,
      padId,
      hp: maxHp,
      maxHp,
      constructed: true,
      buildProgress: 1,
      buildTime: spec.buildTime,
      costPaid: { ...spec.cost },
      assignedWorkerIds: [],
      queueBlueprint: null,
      batchRemaining: 0,
      batchTotal: 0,
      produceProgress: 0,
      fireCooldown: 0,
      turretAngle: faction === 'player' ? 0 : Math.PI,
      repairingActive: false,
      hitFlash: 0,
    };
    this.buildings.push(b);
    if (padId) {
      const pad = this.terrain.buildPads.find((p) => p.id === padId);
      if (pad) pad.occupiedByBuildingId = b.id;
    }
    return b;
  }

  spawnWorker(faction: Faction, x: number, y: number): WorkerUnit {
    const w: WorkerUnit = {
      id: this.uid('wrk'),
      faction,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: faction === 'player' ? 0 : Math.PI,
      hp: 65,
      maxHp: 65,
      radius: 0.78,
      task: 'idle',
      cargoKind: null,
      cargoAmount: 0,
      targetNodeId: null,
      targetBuildingId: null,
      dropoffId: null,
      harvestTimer: 0,
      retreatTimer: 0,
      path: [],
      pathIndex: 0,
      stuckTimer: 0,
      lastPos: { x, y },
      hitFlash: 0,
    };
    this.workers.push(w);
    return w;
  }

  hasLab(faction: Faction): boolean {
    return this.buildings.some((b) => b.faction === faction && b.type === 'lab' && b.constructed);
  }

  getValidationContext(faction: Faction) {
    const lv = this.config.levelConfig;
    return {
      crystalsEnabled: lv.crystalsEnabled,
      labRequiredForT2: lv.labRequiredForT2,
      hasLab: this.hasLab(faction),
      allowedChassis:
        faction === 'enemy' && !this.config.handicapDisabled ? lv.enemyAllowedChassis : undefined,
    };
  }

  evaluateBlueprint(faction: Faction, bp: RobotBlueprint): ComputedBlueprintStats {
    return computeBlueprintStats(bp, this.getValidationContext(faction));
  }

  spawnRobot(
    faction: Faction,
    bp: RobotBlueprint,
    x: number,
    y: number,
    garrison = false,
  ): CombatRobot {
    const stats = this.evaluateBlueprint(faction, bp);
    const radius = bp.chassis === 'heavy' ? 1.55 : bp.chassis === 'medium' ? 1.2 : 0.95;
    const robot: CombatRobot = {
      id: this.uid('bot'),
      faction,
      blueprint: { ...bp },
      stats,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: faction === 'player' ? 0 : Math.PI,
      turretAngle: faction === 'player' ? 0 : Math.PI,
      hp: stats.hp,
      maxHp: stats.hp,
      radius,
      heat: 0,
      overheated: false,
      fireCooldown: this.rng.range(0, 0.25),
      deployProgress: stats.needsDeploy ? 0 : stats.deployTime,
      deployed: !stats.needsDeploy,
      retreating: false,
      garrison,
      targetId: null,
      path: [],
      pathIndex: 0,
      repathCooldown: 0,
      stuckTimer: 0,
      lastPos: { x, y },
      hitFlash: 0,
      muzzleFlash: 0,
      walkPhase: this.rng.range(0, Math.PI * 2),
    };
    this.robots.push(robot);
    this.factions[faction].stats.robotsBuilt++;
    return robot;
  }

  // --- Public Player / Agent Action API ---

  applyBlueprint(faction: Faction, bp: RobotBlueprint): { ok: boolean; stats: ComputedBlueprintStats } {
    const stats = this.evaluateBlueprint(faction, bp);
    if (!stats.valid) return { ok: false, stats };
    this.factions[faction].production.activeBlueprint = { ...bp };
    this.factions[faction].production.pendingBlueprint = null;
    this.addEvent(
      faction,
      'production',
      `${bp.name}: ${bp.chassis}/${bp.armor}/${bp.weapon} (${stats.cost.metal}M/${stats.cost.components}C)`,
    );
    return { ok: true, stats };
  }

  setBatchSize(faction: Faction, size: number): void {
    this.factions[faction].production.batchSize = Math.max(1, Math.min(6, Math.round(size)));
  }

  setCrystalReserve(faction: Faction, reserve: number): void {
    this.factions[faction].economy.crystalReserve = Math.max(0, Math.min(400, Math.round(reserve)));
  }

  applyTactics(faction: Faction, partial: Partial<TacticalConfig>): TacticalConfig {
    const t = this.factions[faction].tactics;
    if (partial.stance) t.stance = partial.stance;
    if (partial.formation) t.formation = partial.formation;
    if (partial.targetPriority) t.targetPriority = partial.targetPriority;
    if (partial.preferredRange) t.preferredRange = partial.preferredRange;
    if (typeof partial.retreatHpRatio === 'number') {
      t.retreatHpRatio = Math.max(0, Math.min(0.5, partial.retreatHpRatio));
    }
    if (partial.rallyZone) t.rallyZone = partial.rallyZone;
    if (typeof partial.focusFront === 'boolean') t.focusFront = partial.focusFront;
    this.addEvent(faction, 'agent', `Tactics: ${t.stance} / ${t.formation} / ${t.targetPriority}`);
    return { ...t };
  }

  hireWorker(faction: Faction): { ok: boolean; reason?: string } {
    const count = this.workers.filter((w) => w.faction === faction).length;
    if (count >= MAX_WORKERS) return { ok: false, reason: 'MAX_WORKERS' };
    const econ = this.factions[faction].economy;
    if (econ.metal < WORKER_COST_METAL) return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    const hq = this.getHq(faction);
    if (!hq) return { ok: false, reason: 'NO_HQ' };
    econ.metal -= WORKER_COST_METAL;
    const dir = faction === 'player' ? 1 : -1;
    this.spawnWorker(faction, hq.x + dir * 4.2, hq.y + this.rng.range(-2.5, 2.5));
    this.addEvent(faction, 'production', `Worker deployed (${count + 1}/${MAX_WORKERS})`);
    return { ok: true };
  }

  canAfford(faction: Faction, cost: ResourceCost): boolean {
    const e = this.factions[faction].economy;
    return e.metal >= cost.metal && e.components >= cost.components && e.crystals >= cost.crystals;
  }

  deductCost(faction: Faction, cost: ResourceCost): void {
    const e = this.factions[faction].economy;
    e.metal = Math.max(0, e.metal - cost.metal);
    e.components = Math.max(0, e.components - cost.components);
    e.crystals = Math.max(0, e.crystals - cost.crystals);
  }

  orderBuilding(
    faction: Faction,
    type: BuildingType,
    zoneOrPadId: BuildPadZone | string = 'base',
    useTwoWorkers = false,
  ): { ok: boolean; buildingId?: string; reason?: string } {
    const spec = BUILDING_CATALOG[type];
    if (!spec || !spec.buildableByPlayer) return { ok: false, reason: 'INVALID_BUILDING' };

    if (
      faction === 'player' &&
      this.config.mode === 'campaign' &&
      !this.config.levelConfig.unlockedPlayerBuildings.includes(type)
    ) {
      return { ok: false, reason: 'BUILDING_LOCKED' };
    }

    if (spec.cost.crystals > 0 && !this.config.levelConfig.crystalsEnabled) {
      return { ok: false, reason: 'CRYSTALS_DISABLED' };
    }

    const activeSites = this.buildings.filter((b) => b.faction === faction && !b.constructed);
    if (activeSites.length >= MAX_CONCURRENT_BUILDS) {
      return { ok: false, reason: 'MAX_CONCURRENT_BUILDS' };
    }

    if (!this.canAfford(faction, spec.cost)) {
      return { ok: false, reason: 'INSUFFICIENT_RESOURCES' };
    }

    const pad = this.selectBuildPad(faction, zoneOrPadId, type);
    if (!pad) return { ok: false, reason: 'NO_FREE_PAD' };

    this.deductCost(faction, spec.cost);
    const b: Building = {
      id: this.uid('bld'),
      faction,
      type,
      x: pad.x,
      y: pad.y,
      radius: spec.radius,
      padId: pad.id,
      hp: Math.max(40, Math.round(spec.maxHp * 0.15)),
      maxHp: spec.maxHp,
      constructed: false,
      buildProgress: 0,
      buildTime: spec.buildTime,
      costPaid: { ...spec.cost },
      assignedWorkerIds: [],
      queueBlueprint: null,
      batchRemaining: 0,
      batchTotal: 0,
      produceProgress: 0,
      fireCooldown: 0,
      turretAngle: faction === 'player' ? 0 : Math.PI,
      repairingActive: false,
      hitFlash: 0,
    };
    pad.occupiedByBuildingId = b.id;
    this.buildings.push(b);

    this.assignWorkerToSite(b);
    if (useTwoWorkers) {
      this.assignWorkerToSite(b);
    }
    this.addEvent(faction, 'production', `Construction started: ${type} (${pad.zone})`);
    return { ok: true, buildingId: b.id };
  }

  assignSecondWorker(faction: Faction, buildingId: string): boolean {
    const b = this.buildings.find((x) => x.id === buildingId && x.faction === faction && !x.constructed);
    if (!b || b.assignedWorkerIds.length >= 2) return false;
    return this.assignWorkerToSite(b);
  }

  cancelBuilding(faction: Faction, buildingId: string): boolean {
    const idx = this.buildings.findIndex(
      (b) => b.id === buildingId && b.faction === faction && !b.constructed,
    );
    if (idx === -1) return false;
    const b = this.buildings[idx];
    const econ = this.factions[faction].economy;
    // 75% refund per Section 11
    econ.metal += Math.round(b.costPaid.metal * 0.75);
    econ.components += Math.round(b.costPaid.components * 0.75);
    econ.crystals += Math.round(b.costPaid.crystals * 0.75);
    if (b.padId) {
      const pad = this.terrain.buildPads.find((p) => p.id === b.padId);
      if (pad) pad.occupiedByBuildingId = null;
    }
    for (const w of this.workers) {
      if (w.targetBuildingId === b.id) {
        w.targetBuildingId = null;
        w.task = w.cargoAmount > 0 ? 'return_cargo' : 'idle';
      }
    }
    this.buildings.splice(idx, 1);
    this.addEvent(faction, 'production', `Construction cancelled: ${b.type} (75% refunded)`);
    return true;
  }

  private selectBuildPad(
    faction: Faction,
    zoneOrPadId: BuildPadZone | string,
    type: BuildingType,
  ): BuildPad | null {
    // Explicit pad ID?
    const exact = this.terrain.buildPads.find(
      (p) => p.id === zoneOrPadId && !p.occupiedByBuildingId && (p.owner === faction || p.owner === 'neutral'),
    );
    if (exact) return exact;

    const freePads = this.terrain.buildPads.filter(
      (p) => !p.occupiedByBuildingId && (p.owner === faction || p.owner === 'neutral'),
    );
    if (freePads.length === 0) return null;

    const hq = this.getHq(faction);
    const hqPos = hq ? { x: hq.x, y: hq.y } : faction === 'player' ? PLAYER_HQ_POS : ENEMY_HQ_POS;

    // Prefer matching zone
    const wantedZone =
      zoneOrPadId === 'forward' || zoneOrPadId === 'north' || zoneOrPadId === 'south' || zoneOrPadId === 'base'
        ? zoneOrPadId
        : type === 'forward_dropoff'
          ? 'forward'
          : 'base';

    let candidates = freePads.filter((p) => p.zone === wantedZone);
    if (wantedZone === 'forward') {
      // Pick forward/neutral pads closer to our side first
      candidates = freePads.filter((p) => p.owner === 'neutral' || p.zone === 'forward');
    }
    if (candidates.length === 0) {
      candidates = freePads.filter((p) => p.owner === faction);
    }
    if (candidates.length === 0) {
      candidates = freePads;
    }

    // For turrets & repair docks in base, prefer pads closer to front (center x=50)
    if (wantedZone === 'base' && (type === 'turret' || type === 'repair_dock')) {
      candidates.sort((a, b) => Math.abs(a.x - 50) - Math.abs(b.x - 50));
      return candidates[0];
    }

    candidates.sort(
      (a, b) => Math.hypot(a.x - hqPos.x, a.y - hqPos.y) - Math.hypot(b.x - hqPos.x, b.y - hqPos.y),
    );
    return candidates[0];
  }

  private assignWorkerToSite(site: Building): boolean {
    if (site.assignedWorkerIds.length >= 2) return false;
    // Choose nearest worker of same faction with smallest cargo, not already building & not retreating
    const available = this.workers.filter(
      (w) =>
        w.faction === site.faction &&
        w.task !== 'build' &&
        w.task !== 'retreat' &&
        !site.assignedWorkerIds.includes(w.id),
    );
    if (available.length === 0) return false;

    available.sort((a, b) => {
      const scoreA = a.cargoAmount * 1.4 + Math.hypot(a.x - site.x, a.y - site.y);
      const scoreB = b.cargoAmount * 1.4 + Math.hypot(b.x - site.x, b.y - site.y);
      return scoreA - scoreB;
    });
    const chosen = available[0];
    chosen.task = 'build';
    chosen.targetBuildingId = site.id;
    chosen.path = this.terrain.findPathAStar({ x: chosen.x, y: chosen.y }, { x: site.x, y: site.y }, 1);
    chosen.pathIndex = 0;
    site.assignedWorkerIds.push(chosen.id);
    return true;
  }

  getHq(faction: Faction): Building | undefined {
    return this.buildings.find((b) => b.faction === faction && b.type === 'hq');
  }

  addEvent(
    faction: Faction | 'system',
    kind: GameEventLog['kind'],
    text: string,
  ): void {
    this.events.push({ time: this.time, faction, kind, text });
    if (this.events.length > 80) {
      this.events.shift();
    }
  }

  // --- Main Deterministic Step ---

  step(rawDt: number): void {
    if (this.paused || this.winner) return;
    const dt = Math.min(0.1, rawDt) * this.speedMultiplier;
    // Fixed sub-steps for determinism & smooth collision
    const subStep = 0.05;
    let remaining = dt;
    while (remaining > 0.0001 && !this.winner) {
      const stepDt = Math.min(subStep, remaining);
      this.fixedTick(stepDt);
      remaining -= stepDt;
    }
  }

  private fixedTick(dt: number): void {
    this.time += dt;
    this.tickCount++;

    this.updatePowerAndEconomy(dt);
    this.updateWorkers(dt);
    this.updateBuildings(dt);
    this.updateRobots(dt);
    this.updateProjectiles(dt);
    this.updateParticles(dt);

    // Update Fog & Intel at 4 Hz
    this.fogTimer += dt;
    if (this.fogTimer >= 0.25) {
      this.fogTimer = 0;
      const revealAll = this.config.mode === 'ai_vs_ai' || this.config.mode === 'test_stand';
      this.fog.update(this.terrain, this.buildings, this.robots, this.workers, revealAll);

      for (const faction of ['player', 'enemy'] as Faction[]) {
        const opp: Faction = faction === 'player' ? 'enemy' : 'player';
        const oppBp = this.factions[opp].production.activeBlueprint;
        const oppSummary = `${oppBp.chassis}/${oppBp.armor}/${oppBp.weapon}`;
        this.factions[faction].intel = this.fog.computeIntelFor(
          faction,
          this.time,
          this.factions[faction].intel,
          this.buildings,
          this.robots,
          this.workers,
          oppSummary,
        );
      }
    }

    // Rule-based AI decision ticks (respecting equal rate limit cooldown per Section 10)
    this.aiTimer += dt;
    if (this.aiTimer >= 2.0) {
      this.aiTimer = 0;
      if (this.config.enemyUseRuleAi && this.config.mode !== 'test_stand') {
        runRuleAiForFaction(this, 'enemy');
      }
      if (this.config.playerUseRuleAi) {
        runRuleAiForFaction(this, 'player');
      }
    }

    // Income rate rolling average
    this.incomeSampleTimer += dt;
    if (this.incomeSampleTimer >= 2.0) {
      for (const faction of ['player', 'enemy'] as Faction[]) {
        const econ = this.factions[faction].economy;
        econ.metalIncomePerSec = Number(
          (econ.metalIncomePerSec * 0.5 + (this.recentMetalGain[faction] / this.incomeSampleTimer) * 0.5).toFixed(1),
        );
        econ.crystalsIncomePerSec = Number(
          (
            econ.crystalsIncomePerSec * 0.5 +
            (this.recentCrystalGain[faction] / this.incomeSampleTimer) * 0.5
          ).toFixed(1),
        );
        this.recentMetalGain[faction] = 0;
        this.recentCrystalGain[faction] = 0;
      }
      this.incomeSampleTimer = 0;
    }

    this.checkVictory();
  }

  private updatePowerAndEconomy(dt: number): void {
    for (const faction of ['player', 'enemy'] as Faction[]) {
      const econ = this.factions[faction].economy;
      let produced = 0;
      let demand = 0;

      for (const b of this.buildings) {
        if (b.faction !== faction || !b.constructed) continue;
        const spec = BUILDING_CATALOG[b.type];
        produced += spec.powerProduce;
        if (spec.activePowerOnly) {
          if (b.repairingActive) demand += spec.powerUse;
        } else {
          demand += spec.powerUse;
        }
      }

      // Base refinery uses 10 kW when refining
      const canRefine = econ.metal > 45 && econ.components < 420;
      if (canRefine) demand += 10;

      econ.powerProduced = produced;
      econ.powerDemand = demand;
      econ.powerEfficiency =
        demand <= produced || demand === 0 ? 1.0 : Math.max(0.35, produced / demand);

      // Automatic component refining from metal
      if (canRefine) {
        const metalToConvert = 5.4 * econ.powerEfficiency * dt;
        if (econ.metal >= metalToConvert) {
          econ.metal -= metalToConvert;
          const compProduced = metalToConvert * 0.85;
          econ.components += compProduced;
          econ.componentsRatePerSec = Number((5.4 * 0.85 * econ.powerEfficiency).toFixed(1));
        }
      } else {
        econ.componentsRatePerSec = 0;
      }

      // Anti-softlock: free replacement worker if faction lost all workers
      const workerCount = this.workers.filter((w) => w.faction === faction).length;
      if (workerCount === 0) {
        econ.freeWorkerTimer += dt;
        if (econ.freeWorkerTimer >= 7.5) {
          econ.freeWorkerTimer = 0;
          const hq = this.getHq(faction);
          if (hq) {
            const dir = faction === 'player' ? 1 : -1;
            this.spawnWorker(faction, hq.x + dir * 4, hq.y);
            this.addEvent(faction, 'info', 'HQ deployed free emergency worker');
          }
        }
      } else {
        econ.freeWorkerTimer = 0;
      }
    }
  }

  private updateWorkers(dt: number): void {
    // Re-assign workers to unconstructed sites if they have 0 active workers
    for (const site of this.buildings) {
      if (site.constructed) continue;
      site.assignedWorkerIds = site.assignedWorkerIds.filter((wid) =>
        this.workers.some((w) => w.id === wid && w.targetBuildingId === site.id && w.task === 'build'),
      );
      if (site.assignedWorkerIds.length === 0) {
        this.assignWorkerToSite(site);
      }
    }

    for (const w of this.workers) {
      if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt * 3);

      const hq = this.getHq(w.faction);
      const speedBase = 4.6;
      const swampMult = this.terrain.movementMultiplier(w.x, w.y, 0.5);
      const moveSpeed = speedBase * swampMult;

      if (w.task === 'retreat') {
        w.retreatTimer -= dt;
        if (hq) {
          this.steerUnitAlongPath(w, { x: hq.x, y: hq.y }, moveSpeed * 1.1, dt, 1);
          if (Math.hypot(w.x - hq.x, w.y - hq.y) < hq.radius + 3.5 && w.retreatTimer <= 0) {
            w.task = w.targetBuildingId ? 'build' : w.cargoAmount > 0 ? 'return_cargo' : 'idle';
          }
        }
        if (w.retreatTimer <= -2) {
          w.task = w.cargoAmount > 0 ? 'return_cargo' : 'idle';
        }
        continue;
      }

      if (w.task === 'build') {
        const site = this.buildings.find((b) => b.id === w.targetBuildingId && !b.constructed);
        if (!site) {
          w.targetBuildingId = null;
          w.task = w.cargoAmount > 0 ? 'return_cargo' : 'idle';
          continue;
        }
        const dist = Math.hypot(w.x - site.x, w.y - site.y);
        if (dist > site.radius + 2.3) {
          this.steerUnitAlongPath(w, { x: site.x, y: site.y }, moveSpeed, dt, 1);
        } else {
          w.vx = 0;
          w.vy = 0;
          w.angle = Math.atan2(site.y - w.y, site.x - w.x);
          // Construction progress happens in updateBuildings so 2 workers combine at x1.6
        }
        continue;
      }

      if (w.task === 'return_cargo') {
        const dropoff = this.findNearestDropoff(w.faction, w.x, w.y);
        if (!dropoff) {
          w.task = 'idle';
          continue;
        }
        const dist = Math.hypot(w.x - dropoff.x, w.y - dropoff.y);
        if (dist > dropoff.radius + 1.8) {
          this.steerUnitAlongPath(w, { x: dropoff.x, y: dropoff.y }, moveSpeed * 0.92, dt, 1);
        } else {
          // Deliver cargo
          const econ = this.factions[w.faction].economy;
          const mult =
            w.faction === 'enemy' && !this.config.handicapDisabled
              ? this.config.levelConfig.enemyIncomeMult
              : 1.0;
          if (w.cargoKind === 'crystal') {
            const amount = Math.round(w.cargoAmount * mult);
            econ.crystals += amount;
            this.factions[w.faction].stats.crystalsHarvested += amount;
            this.recentCrystalGain[w.faction] += amount;
            this.spawnFloatingText(dropoff.x, dropoff.y - 1.5, `+${amount} ◆`, '#64f4ff');
          } else {
            const amount = Math.round(w.cargoAmount * mult);
            econ.metal += amount;
            this.factions[w.faction].stats.metalHarvested += amount;
            this.recentMetalGain[w.faction] += amount;
          }
          w.cargoAmount = 0;
          w.cargoKind = null;
          w.task = 'idle';
        }
        continue;
      }

      if (w.task === 'harvest') {
        const node = this.terrain.resourceNodes.find((n) => n.id === w.targetNodeId && n.amount > 0);
        if (!node) {
          w.targetNodeId = null;
          w.task = w.cargoAmount > 0 ? 'return_cargo' : 'idle';
          continue;
        }
        const dist = Math.hypot(w.x - node.x, w.y - node.y);
        if (dist > 2.4) {
          w.task = 'move_to_node';
          continue;
        }
        w.vx = 0;
        w.vy = 0;
        w.angle = Math.atan2(node.y - w.y, node.x - w.x);
        const harvestDuration = node.kind === 'crystal' ? 7.6 : node.kind === 'wreckage' ? 2.4 : 3.6;
        w.harvestTimer += dt;
        if (w.harvestTimer >= harvestDuration) {
          w.harvestTimer = 0;
          const cap = node.kind === 'crystal' ? 25 : 22;
          const taken = Math.min(cap, node.amount);
          node.amount -= taken;
          w.cargoKind = node.kind === 'crystal' ? 'crystal' : 'metal';
          w.cargoAmount = taken;
          w.task = 'return_cargo';
          w.path = [];
          // Remove depleted wreckage
          if (node.kind === 'wreckage' && node.amount <= 0) {
            const idx = this.terrain.resourceNodes.indexOf(node);
            if (idx !== -1) this.terrain.resourceNodes.splice(idx, 1);
          }
        }
        continue;
      }

      if (w.task === 'move_to_node') {
        const node = this.terrain.resourceNodes.find((n) => n.id === w.targetNodeId && n.amount > 0);
        if (!node) {
          w.targetNodeId = null;
          w.task = 'idle';
          continue;
        }
        const dist = Math.hypot(w.x - node.x, w.y - node.y);
        if (dist <= 2.3) {
          w.task = 'harvest';
          w.harvestTimer = 0;
        } else {
          this.steerUnitAlongPath(w, { x: node.x, y: node.y }, moveSpeed, dt, 1);
        }
        continue;
      }

      // Idle: pick best resource node
      const chosen = this.chooseResourceNodeForWorker(w);
      if (chosen) {
        w.targetNodeId = chosen.id;
        w.task = 'move_to_node';
        w.path = this.terrain.findPathAStar({ x: w.x, y: w.y }, { x: chosen.x, y: chosen.y }, 1);
        w.pathIndex = 0;
      }
    }
  }

  private findNearestDropoff(faction: Faction, x: number, y: number): Building | null {
    const dropoffs = this.buildings.filter(
      (b) => b.faction === faction && b.constructed && (b.type === 'hq' || b.type === 'forward_dropoff'),
    );
    if (dropoffs.length === 0) return null;
    dropoffs.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    return dropoffs[0];
  }

  private chooseResourceNodeForWorker(worker: WorkerUnit): ResourceNode | null {
    const faction = worker.faction;
    const econ = this.factions[faction].economy;
    const activeNodes = this.terrain.resourceNodes.filter((n) => n.amount > 0);
    if (activeNodes.length === 0) return null;

    // Auto-switch a portion of workers to crystals if crystals < crystalReserve
    if (this.config.levelConfig.crystalsEnabled && econ.crystals < econ.crystalReserve) {
      const crystalNodes = activeNodes.filter((n) => n.kind === 'crystal');
      if (crystalNodes.length > 0) {
        const alreadyCrystal = this.workers.filter(
          (w) =>
            w.faction === faction &&
            w.id !== worker.id &&
            (w.cargoKind === 'crystal' ||
              (w.targetNodeId &&
                activeNodes.find((n) => n.id === w.targetNodeId)?.kind === 'crystal')),
        ).length;
        const totalWorkers = this.workers.filter((w) => w.faction === faction).length;
        const targetCrystalWorkers = Math.max(1, Math.min(2, Math.floor(totalWorkers * 0.4)));
        if (alreadyCrystal < targetCrystalWorkers) {
          crystalNodes.sort(
            (a, b) =>
              Math.hypot(a.x - worker.x, a.y - worker.y) - Math.hypot(b.x - worker.x, b.y - worker.y),
          );
          return crystalNodes[0];
        }
      }
    }

    // Prefer nearby safe metal or nearby wreckage (avoiding enemy-camped spots)
    const metalAndScrap = activeNodes.filter((n) => n.kind !== 'crystal');
    if (metalAndScrap.length === 0) return activeNodes[0];

    const dropoff = this.findNearestDropoff(faction, worker.x, worker.y);
    const refX = dropoff ? dropoff.x : worker.x;
    const refY = dropoff ? dropoff.y : worker.y;

    let best: ResourceNode | null = null;
    let bestScore = Infinity;
    for (const node of metalAndScrap) {
      const dist = Math.hypot(node.x - refX, node.y - refY);
      // Avoid sending workers directly into enemy safe deposits
      const isEnemySafe =
        (faction === 'player' && node.zone === 'enemy_safe') ||
        (faction === 'enemy' && node.zone === 'player_safe');
      if (isEnemySafe) continue;

      // Count crowding at node
      const crowding = this.workers.filter(
        (w) => w.faction === faction && w.targetNodeId === node.id && w.id !== worker.id,
      ).length;
      const scrapBonus = node.kind === 'wreckage' ? -8 : 0;
      const enemyThreat = this.robots.some(
        (r) => r.faction !== faction && Math.hypot(r.x - node.x, r.y - node.y) < 11,
      )
        ? 45
        : 0;
      const score = dist + crowding * 9 + scrapBonus + enemyThreat;
      if (score < bestScore) {
        bestScore = score;
        best = node;
      }
    }
    return best ?? metalAndScrap[0];
  }

  private updateBuildings(dt: number): void {
    for (const b of this.buildings) {
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt * 3);

      // 1) Under construction: progress ONLY while assigned worker(s) stand beside frame
      if (!b.constructed) {
        const activeBuilders = this.workers.filter(
          (w) =>
            w.faction === b.faction &&
            w.task === 'build' &&
            w.targetBuildingId === b.id &&
            Math.hypot(w.x - b.x, w.y - b.y) <= b.radius + 2.5,
        );
        if (activeBuilders.length > 0) {
          // 2 workers build at x1.6 speed per Section 11; power does NOT slow construction!
          const speedMult = activeBuilders.length >= 2 ? 1.6 : 1.0;
          const progressDelta = (dt * speedMult) / b.buildTime;
          b.buildProgress = Math.min(1, b.buildProgress + progressDelta);
          b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.85 * progressDelta);
          if (b.buildProgress >= 1) {
            b.constructed = true;
            b.hp = b.maxHp;
            for (const w of activeBuilders) {
              w.targetBuildingId = null;
              w.task = w.cargoAmount > 0 ? 'return_cargo' : 'idle';
            }
            b.assignedWorkerIds = [];
            this.addEvent(b.faction, 'production', `Completed: ${b.type}`);
          }
        }
        continue;
      }

      const factionState = this.factions[b.faction];
      const econ = factionState.economy;

      // 2) Factory production loop
      if (b.type === 'factory') {
        const currentArmy = this.robots.filter((r) => r.faction === b.faction).length;
        if (b.batchRemaining <= 0 && factionState.production.autoProduce && currentArmy < econ.unitCap) {
          // Start a fresh batch using the latest activeBlueprint!
          const bp = factionState.production.activeBlueprint;
          const stats = this.evaluateBlueprint(b.faction, bp);
          if (stats.valid) {
            b.queueBlueprint = { ...bp };
            b.batchTotal = factionState.production.batchSize;
            b.batchRemaining = b.batchTotal;
            b.produceProgress = 0;
          }
        }

        if (b.batchRemaining > 0 && b.queueBlueprint && currentArmy < econ.unitCap) {
          const stats = this.evaluateBlueprint(b.faction, b.queueBlueprint);
          if (!stats.valid) {
            b.batchRemaining = 0;
            b.produceProgress = 0;
          } else if (b.produceProgress === 0) {
            // Pay upfront for each robot in the batch when starting assembly
            if (this.canAfford(b.faction, stats.cost)) {
              this.deductCost(b.faction, stats.cost);
              b.produceProgress = 0.001;
            }
          } else {
            b.produceProgress += (dt * econ.powerEfficiency) / stats.buildTime;
            if (b.produceProgress >= 1) {
              b.produceProgress = 0;
              b.batchRemaining--;
              const dir = b.faction === 'player' ? 1 : -1;
              const sx = b.x + dir * (b.radius + 1.8);
              const sy = b.y + this.rng.range(-1.6, 1.6);
              this.spawnRobot(b.faction, b.queueBlueprint, sx, sy, false);
              if (b.batchRemaining <= 0) {
                b.queueBlueprint = null;
              }
            }
          }
        }
      }

      // 3) Repair Dock & HQ light healing
      if (b.type === 'repair_dock' || b.type === 'hq') {
        const healRadius = b.type === 'repair_dock' ? 7.0 : 5.8;
        const healRate = b.type === 'repair_dock' ? 25 * econ.powerEfficiency : 8;
        let healedAny = false;
        for (const r of this.robots) {
          if (r.faction !== b.faction || r.hp >= r.maxHp) continue;
          if (Math.hypot(r.x - b.x, r.y - b.y) <= healRadius) {
            r.hp = Math.min(r.maxHp, r.hp + healRate * dt);
            healedAny = true;
            if (r.retreating && r.hp >= r.maxHp * 0.85) {
              r.retreating = false;
            }
            if (this.rng.next() < dt * 4) {
              this.spawnParticle(r.x, r.y, 1.2, '#42f59b', 'heal');
            }
          }
        }
        b.repairingActive = healedAny;
      }

      // 4) Turret & Artillery Turret combat
      if (b.type === 'turret' || b.type === 'artillery_turret') {
        b.fireCooldown = Math.max(0, b.fireCooldown - dt * econ.powerEfficiency);
        if (b.fireCooldown <= 0) {
          const spec = BUILDING_CATALOG[b.type];
          const range = spec.range ?? 15;
          const indirect = !!spec.indirect;
          const target = this.findTurretTarget(b, range, indirect);
          if (target) {
            b.turretAngle = Math.atan2(target.y - b.y, target.x - b.x);
            const fireInterval = indirect ? 2.2 : 0.45;
            b.fireCooldown = fireInterval;
            const dmg = indirect ? 70 : 16;
            this.projectiles.push({
              id: this.uid('prj'),
              faction: b.faction,
              kind: indirect ? 'mortar' : 'turret',
              x: b.x,
              y: b.y,
              startX: b.x,
              startY: b.y,
              targetX: target.x,
              targetY: target.y,
              targetId: target.id,
              progress: 0,
              duration: indirect ? 1.1 : 0.24,
              arcHeight: indirect ? 8.5 : 0.4,
              damage: dmg,
              splash: indirect ? 3.2 : 0.4,
              armorPierce: indirect ? 0.3 : 0.15,
              indirect,
              color: b.faction === 'player' ? '#47e0ff' : '#ff6b2b',
            });
          }
        }
      }
    }
  }

  private findTurretTarget(
    b: Building,
    range: number,
    indirect: boolean,
  ): { id: string; x: number; y: number } | null {
    const opp: Faction = b.faction === 'player' ? 'enemy' : 'player';
    let best: { id: string; x: number; y: number; dist: number } | null = null;
    for (const r of this.robots) {
      if (r.faction !== opp) continue;
      const dist = Math.hypot(r.x - b.x, r.y - b.y);
      if (dist > range || (indirect && dist < 5.5)) continue;
      if (!this.fog.isVisible(b.faction, r.x, r.y)) continue;
      if (!indirect && !this.terrain.hasLineOfSight(b.x, b.y, r.x, r.y)) continue;
      if (!best || dist < best.dist) {
        best = { id: r.id, x: r.x, y: r.y, dist };
      }
    }
    return best;
  }

  private updateRobots(dt: number): void {
    for (const r of this.robots) {
      if (r.hitFlash > 0) r.hitFlash = Math.max(0, r.hitFlash - dt * 3);
      if (r.muzzleFlash > 0) r.muzzleFlash = Math.max(0, r.muzzleFlash - dt * 6);
      if (r.fireCooldown > 0) r.fireCooldown = Math.max(0, r.fireCooldown - dt);
      if (r.repathCooldown > 0) r.repathCooldown = Math.max(0, r.repathCooldown - dt);

      // Heat dissipation
      if (r.heat > 0) {
        r.heat = Math.max(0, r.heat - r.stats.coolingPerSec * dt);
        if (r.overheated && r.heat <= r.stats.heatCapacity * 0.42) {
          r.overheated = false;
        }
      }

      const tactics = this.factions[r.faction].tactics;

      // Check retreat condition (garrison units never retreat away from HQ)
      if (!r.garrison && tactics.retreatHpRatio > 0 && r.hp / r.maxHp <= tactics.retreatHpRatio) {
        r.retreating = true;
      } else if (r.retreating && r.hp / r.maxHp >= 0.85) {
        r.retreating = false;
      }

      const swampMult = this.terrain.movementMultiplier(r.x, r.y, r.stats.swampMult);
      const effectiveSpeed = r.stats.speed * swampMult;

      // 1) Retreating to Repair Dock or HQ
      if (r.retreating) {
        const healSite = this.findNearestHealSite(r.faction, r.x, r.y);
        if (healSite) {
          const d = Math.hypot(healSite.x - r.x, healSite.y - r.y);
          if (d > 4.2) {
            this.steerRobot(r, { x: healSite.x, y: healSite.y }, effectiveSpeed, dt);
          } else {
            r.vx = 0;
            r.vy = 0;
          }
        }
        continue;
      }

      // 2) Acquire visible target
      const target = this.acquireTargetForRobot(r, tactics);

      if (target) {
        const dist = Math.hypot(target.x - r.x, target.y - r.y);
        const weapon = WEAPON_CATALOG[r.blueprint.weapon];
        const canSeeDirect =
          r.stats.indirect || this.terrain.hasLineOfSight(r.x, r.y, target.x, target.y);

        // Preferred engagement distance based on tactics + weapon
        const rangeFactor =
          tactics.preferredRange === 'max'
            ? 0.94
            : tactics.preferredRange === 'close'
              ? 0.58
              : r.stats.indirect
                ? 0.88
                : 0.8;
        const desiredRange = Math.max(weapon.minRange + 1.5, r.stats.range * rangeFactor);

        const inRange = dist <= r.stats.range && dist >= weapon.minRange && canSeeDirect;

        // Kiting / standoff logic for skirmish_ranged or artillery if enemy gets too close
        const tooClose =
          (r.stats.indirect && dist < weapon.minRange + 2.5) ||
          (tactics.stance === 'skirmish_ranged' && r.stats.range >= 14 && dist < r.stats.range * 0.52);

        if (tooClose && !r.garrison) {
          const awayX = r.x - (target.x - r.x) * 0.6;
          const awayY = r.y - (target.y - r.y) * 0.6;
          this.steerRobot(
            r,
            {
              x: Math.max(4, Math.min(MAP_WIDTH - 4, awayX)),
              y: Math.max(4, Math.min(MAP_HEIGHT - 4, awayY)),
            },
            effectiveSpeed,
            dt,
          );
          r.deployed = !r.stats.needsDeploy;
          r.deployProgress = 0;
        } else if (!inRange || (!r.garrison && dist > desiredRange + 1.5 && tactics.stance === 'advance')) {
          // Move closer (or around forest to get LOS)
          if (r.garrison) {
            const hq = this.getHq(r.faction);
            if (hq && Math.hypot(target.x - hq.x, target.y - hq.y) < 22) {
              this.steerRobot(r, { x: target.x, y: target.y }, effectiveSpeed, dt);
            } else if (hq && Math.hypot(r.x - hq.x, r.y - hq.y) > 10) {
              this.steerRobot(r, { x: hq.x - 5, y: hq.y }, effectiveSpeed, dt);
            }
          } else {
            this.steerRobot(r, { x: target.x, y: target.y }, effectiveSpeed, dt);
          }
          if (r.stats.needsDeploy) {
            r.deployed = false;
            r.deployProgress = 0;
          }
        } else {
          // Stop and engage
          r.vx *= 0.65;
          r.vy *= 0.65;
          const aimAngle = Math.atan2(target.y - r.y, target.x - r.x);
          r.turretAngle = aimAngle;
          // Face front armor toward threat!
          r.angle = this.lerpAngle(r.angle, aimAngle, Math.min(1, dt * 6));

          if (r.stats.needsDeploy && !r.deployed) {
            r.deployProgress += dt;
            if (r.deployProgress >= r.stats.deployTime) {
              r.deployed = true;
            }
          }

          if (r.deployed && !r.overheated && r.fireCooldown <= 0) {
            this.fireRobotWeapon(r, target);
          }
        }
        continue;
      }

      // 3) No target visible: execute tactical movement objective
      if (r.garrison) {
        const hq = this.getHq(r.faction);
        if (hq && Math.hypot(r.x - hq.x, r.y - hq.y) > 10.5) {
          const dir = r.faction === 'player' ? 1 : -1;
          this.steerRobot(r, { x: hq.x + dir * 7, y: hq.y }, effectiveSpeed, dt);
        } else {
          r.vx = 0;
          r.vy = 0;
        }
        continue;
      }

      const goal = this.computeTacticalGoal(r, tactics);
      const distGoal = Math.hypot(goal.x - r.x, goal.y - r.y);
      if (distGoal > 3.5) {
        this.steerRobot(r, goal, effectiveSpeed, dt);
        if (r.stats.needsDeploy) {
          r.deployed = false;
          r.deployProgress = 0;
        }
      } else {
        r.vx *= 0.7;
        r.vy *= 0.7;
      }
    }

    // Soft separation between robots to prevent stacking
    for (let i = 0; i < this.robots.length; i++) {
      const a = this.robots[i];
      for (let j = i + 1; j < this.robots.length; j++) {
        const b = this.robots[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = (a.radius + b.radius) * 0.92;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.0001 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) * 0.35;
          const nx = dx / dist;
          const ny = dy / dist;
          if (this.terrain.isPassable(a.x - nx * push, a.y - ny * push, 1)) {
            a.x -= nx * push;
            a.y -= ny * push;
          }
          if (this.terrain.isPassable(b.x + nx * push, b.y + ny * push, 1)) {
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }
    }
  }

  private findNearestHealSite(faction: Faction, x: number, y: number): Building | null {
    const docks = this.buildings.filter(
      (b) => b.faction === faction && b.constructed && b.type === 'repair_dock',
    );
    if (docks.length > 0) {
      docks.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      return docks[0];
    }
    return this.getHq(faction) ?? null;
  }

  private computeTacticalGoal(r: CombatRobot, tactics: TacticalConfig): Vec2 {
    const isPlayer = r.faction === 'player';
    const enemyHq = this.getHq(isPlayer ? 'enemy' : 'player');
    const ownHq = this.getHq(r.faction);
    const enemyPos = enemyHq
      ? { x: enemyHq.x, y: enemyHq.y }
      : isPlayer
        ? ENEMY_HQ_POS
        : PLAYER_HQ_POS;
    const ownPos = ownHq ? { x: ownHq.x, y: ownHq.y } : isPlayer ? PLAYER_HQ_POS : ENEMY_HQ_POS;

    // Formation lateral offset based on deterministic hash of robot ID
    const hash = Number(r.id.split('-')[1] || 1);
    const laneOffset = ((hash % 7) - 3) * 2.4;
    const depthOffset =
      tactics.formation === 'screened_ranged' && r.stats.range >= 14
        ? isPlayer
          ? -5
          : 5
        : tactics.formation === 'wedge'
          ? (Math.abs((hash % 5) - 2) * (isPlayer ? -1.5 : 1.5))
          : 0;

    if (tactics.stance === 'defend_base') {
      const dir = isPlayer ? 1 : -1;
      return {
        x: Math.max(5, Math.min(MAP_WIDTH - 5, ownPos.x + dir * 14 + depthOffset)),
        y: Math.max(5, Math.min(MAP_HEIGHT - 5, ownPos.y + laneOffset * 1.3)),
      };
    }

    if (tactics.stance === 'guard_workers') {
      // Guard workers & active construction workers (Section 11)
      const buildingWorkers = this.workers.filter(
        (w) => w.faction === r.faction && (w.task === 'build' || w.task === 'harvest' || w.task === 'move_to_node'),
      );
      if (buildingWorkers.length > 0) {
        const w = buildingWorkers[hash % buildingWorkers.length];
        return { x: w.x + (isPlayer ? 2.5 : -2.5), y: w.y };
      }
      return { x: ownPos.x + (isPlayer ? 12 : -12), y: ownPos.y + laneOffset };
    }

    if (tactics.stance === 'hold') {
      const rallyX =
        tactics.rallyZone === 'base'
          ? isPlayer
            ? 24
            : 76
          : tactics.rallyZone === 'forward'
            ? isPlayer
              ? 58
              : 42
            : 50;
      const rallyY =
        tactics.rallyZone === 'north' ? 13 : tactics.rallyZone === 'south' ? 47 : 30;
      return {
        x: Math.max(5, Math.min(MAP_WIDTH - 5, rallyX + depthOffset)),
        y: Math.max(5, Math.min(MAP_HEIGHT - 5, rallyY + laneOffset)),
      };
    }

    if (tactics.stance === 'flank_north') {
      if ((isPlayer && r.x < 68) || (!isPlayer && r.x > 32)) {
        if (r.y > 16) {
          return { x: isPlayer ? Math.min(72, r.x + 14) : Math.max(28, r.x - 14), y: 9 };
        }
        return { x: isPlayer ? 76 : 24, y: 10 + (hash % 3) * 2 };
      }
      return enemyPos;
    }

    if (tactics.stance === 'flank_south') {
      if ((isPlayer && r.x < 68) || (!isPlayer && r.x > 32)) {
        if (r.y < 44) {
          return { x: isPlayer ? Math.min(72, r.x + 14) : Math.max(28, r.x - 14), y: 51 };
        }
        return { x: isPlayer ? 76 : 24, y: 50 - (hash % 3) * 2 };
      }
      return enemyPos;
    }

    // Default: 'advance' or 'skirmish_ranged' toward enemy HQ
    return {
      x: enemyPos.x,
      y: Math.max(8, Math.min(MAP_HEIGHT - 8, enemyPos.y + laneOffset * 0.7)),
    };
  }

  private acquireTargetForRobot(
    r: CombatRobot,
    tactics: TacticalConfig,
  ): { id: string; x: number; y: number; kind: 'robot' | 'worker' | 'building' } | null {
    const opp: Faction = r.faction === 'player' ? 'enemy' : 'player';
    const searchRadius = Math.max(r.stats.range + 9, r.stats.vision + 4);
    let best: { id: string; x: number; y: number; kind: 'robot' | 'worker' | 'building'; score: number } | null =
      null;

    // 1) Enemy combat robots (must be visible to faction via Fog of War)
    for (const e of this.robots) {
      if (e.faction !== opp) continue;
      if (!this.fog.isVisible(r.faction, e.x, e.y)) continue;
      const dist = Math.hypot(e.x - r.x, e.y - r.y);
      if (dist > searchRadius) continue;
      let priorityBonus = 0;
      if (tactics.targetPriority === 'heavy' && e.blueprint.chassis === 'heavy') priorityBonus = -12;
      if (tactics.targetPriority === 'ranged' && e.stats.range >= 14) priorityBonus = -12;
      const losPenalty =
        !r.stats.indirect && !this.terrain.hasLineOfSight(r.x, r.y, e.x, e.y) ? 10 : 0;
      const score = dist + priorityBonus + losPenalty;
      if (!best || score < best.score) {
        best = { id: e.id, x: e.x, y: e.y, kind: 'robot', score };
      }
    }

    // 2) Enemy workers (visible in fog)
    for (const w of this.workers) {
      if (w.faction !== opp) continue;
      if (!this.fog.isVisible(r.faction, w.x, w.y)) continue;
      const dist = Math.hypot(w.x - r.x, w.y - r.y);
      if (dist > searchRadius) continue;
      const priorityBonus = tactics.targetPriority === 'workers' ? -16 : 6;
      const score = dist + priorityBonus;
      if (!best || score < best.score) {
        best = { id: w.id, x: w.x, y: w.y, kind: 'worker', score };
      }
    }

    // 3) Enemy buildings (buildings always visible once in weapon/engage radius or spotted)
    for (const b of this.buildings) {
      if (b.faction !== opp) continue;
      const dist = Math.hypot(b.x - r.x, b.y - r.y);
      if (dist > searchRadius) continue;
      // Can shoot buildings when within vision or spotted
      if (!this.fog.isVisible(r.faction, b.x, b.y) && dist > r.stats.range + 2) continue;
      const priorityBonus =
        tactics.targetPriority === 'structures' ? -14 : b.type === 'turret' || b.type === 'artillery_turret' ? -4 : 5;
      const score = dist + priorityBonus;
      if (!best || score < best.score) {
        best = { id: b.id, x: b.x, y: b.y, kind: 'building', score };
      }
    }

    return best;
  }

  private fireRobotWeapon(
    r: CombatRobot,
    target: { id: string; x: number; y: number },
  ): void {
    const weapon = WEAPON_CATALOG[r.blueprint.weapon];
    r.fireCooldown = 1 / weapon.fireRate;
    r.muzzleFlash = 1.0;
    r.heat = Math.min(r.stats.heatCapacity, r.heat + weapon.heatPerShot);
    if (r.heat >= r.stats.heatCapacity) {
      r.overheated = true;
    }

    const dist = Math.hypot(target.x - r.x, target.y - r.y);
    const projSpeed =
      weapon.projectileKind === 'railgun'
        ? 85
        : weapon.projectileKind === 'mortar'
          ? 20
          : weapon.projectileKind === 'cannon'
            ? 42
            : 36;
    const duration = Math.max(0.08, dist / projSpeed);
    const color =
      weapon.projectileKind === 'plasma'
        ? '#b86bff'
        : weapon.projectileKind === 'railgun'
          ? '#7df9ff'
          : r.faction === 'player'
            ? '#38e8ff'
            : '#ff6e26';

    const muzzleX = r.x + Math.cos(r.turretAngle) * (r.radius + 0.5);
    const muzzleY = r.y + Math.sin(r.turretAngle) * (r.radius + 0.5);

    this.projectiles.push({
      id: this.uid('prj'),
      faction: r.faction,
      kind: weapon.projectileKind,
      x: muzzleX,
      y: muzzleY,
      startX: muzzleX,
      startY: muzzleY,
      targetX: target.x + (weapon.indirect ? this.rng.range(-0.9, 0.9) : 0),
      targetY: target.y + (weapon.indirect ? this.rng.range(-0.9, 0.9) : 0),
      targetId: target.id,
      progress: 0,
      duration,
      arcHeight: weapon.indirect ? Math.min(10, dist * 0.36) : 0.25,
      damage: weapon.damage,
      splash: weapon.splash,
      armorPierce: weapon.armorPierce,
      indirect: weapon.indirect,
      color,
    });
  }

  private steerRobot(r: CombatRobot, goal: Vec2, speed: number, dt: number): void {
    const clearance = r.stats.clearance;
    // Direct path if open & short; otherwise flow field for HQ goals or A* path
    if (this.terrain.hasDirectPath(r.x, r.y, goal.x, goal.y, clearance)) {
      r.path = [goal];
      r.pathIndex = 0;
    } else if (
      (Math.hypot(goal.x - ENEMY_HQ_POS.x, goal.y - ENEMY_HQ_POS.y) < 4 ||
        Math.hypot(goal.x - PLAYER_HQ_POS.x, goal.y - PLAYER_HQ_POS.y) < 4) &&
      r.stuckTimer < 0.8
    ) {
      const flow = this.terrain.sampleFlowDirection(r.x, r.y, goal.x, goal.y, clearance);
      this.applyVelocity(r, flow.x * speed, flow.y * speed, dt, clearance);
      this.checkStuck(r, goal, dt, clearance);
      return;
    } else if (r.path.length === 0 || r.pathIndex >= r.path.length || r.repathCooldown <= 0) {
      r.path = this.terrain.findPathAStar({ x: r.x, y: r.y }, goal, clearance);
      r.pathIndex = 0;
      r.repathCooldown = 1.6;
    }

    this.steerUnitAlongPath(r, goal, speed, dt, clearance);
    this.checkStuck(r, goal, dt, clearance);
  }

  private checkStuck(
    u: { x: number; y: number; lastPos: Vec2; stuckTimer: number; path: Vec2[]; pathIndex: number },
    goal: Vec2,
    dt: number,
    clearance: number,
  ): void {
    const moved = Math.hypot(u.x - u.lastPos.x, u.y - u.lastPos.y);
    if (moved < 0.04) {
      u.stuckTimer += dt;
      if (u.stuckTimer > 1.0) {
        u.stuckTimer = 0;
        // Recompute A* with fallback clearance 1 if heavy chassis got pinched
        u.path = this.terrain.findPathAStar({ x: u.x, y: u.y }, goal, 1);
        u.pathIndex = 0;
        // Small nudge toward passable space
        const angle = this.rng.range(0, Math.PI * 2);
        const nx = u.x + Math.cos(angle) * 0.6;
        const ny = u.y + Math.sin(angle) * 0.6;
        if (this.terrain.isPassable(nx, ny, 1)) {
          u.x = nx;
          u.y = ny;
        }
      }
    } else {
      u.stuckTimer = Math.max(0, u.stuckTimer - dt);
    }
    u.lastPos.x = u.x;
    u.lastPos.y = u.y;
  }

  private steerUnitAlongPath(
    u: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      angle: number;
      path: Vec2[];
      pathIndex: number;
      walkPhase?: number;
      turretAngle?: number;
    },
    goal: Vec2,
    speed: number,
    dt: number,
    clearance: number,
  ): void {
    if (u.path.length === 0 || u.pathIndex >= u.path.length) {
      if (this.terrain.hasDirectPath(u.x, u.y, goal.x, goal.y, clearance)) {
        u.path = [goal];
      } else {
        u.path = this.terrain.findPathAStar({ x: u.x, y: u.y }, goal, clearance);
      }
      u.pathIndex = 0;
    }

    const wp = u.path[u.pathIndex] ?? goal;
    const dx = wp.x - u.x;
    const dy = wp.y - u.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.1 && u.pathIndex < u.path.length - 1) {
      u.pathIndex++;
    }
    if (dist > 0.05) {
      this.applyVelocity(u, (dx / dist) * speed, (dy / dist) * speed, dt, clearance);
    }
  }

  private applyVelocity(
    u: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      angle: number;
      walkPhase?: number;
      turretAngle?: number;
    },
    targetVx: number,
    targetVy: number,
    dt: number,
    clearance: number,
  ): void {
    u.vx = u.vx * 0.55 + targetVx * 0.45;
    u.vy = u.vy * 0.55 + targetVy * 0.45;
    const nx = Math.max(1.5, Math.min(MAP_WIDTH - 1.5, u.x + u.vx * dt));
    const ny = Math.max(1.5, Math.min(MAP_HEIGHT - 1.5, u.y + u.vy * dt));

    if (this.terrain.isPassable(nx, ny, 1)) {
      u.x = nx;
      u.y = ny;
    } else if (this.terrain.isPassable(nx, u.y, 1)) {
      u.x = nx;
    } else if (this.terrain.isPassable(u.x, ny, 1)) {
      u.y = ny;
    }

    if (Math.hypot(u.vx, u.vy) > 0.25) {
      const moveAngle = Math.atan2(u.vy, u.vx);
      u.angle = this.lerpAngle(u.angle, moveAngle, Math.min(1, dt * 8));
      if (typeof u.turretAngle === 'number') {
        u.turretAngle = this.lerpAngle(u.turretAngle, moveAngle, Math.min(1, dt * 4));
      }
      if (typeof u.walkPhase === 'number') {
        u.walkPhase += Math.hypot(u.vx, u.vy) * dt * 2.2;
      }
    }
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      // Track moving targets for direct-fire projectiles slightly
      if (!p.indirect && p.targetId) {
        const tRobot = this.robots.find((r) => r.id === p.targetId);
        if (tRobot) {
          p.targetX = tRobot.x;
          p.targetY = tRobot.y;
        }
      }

      p.progress += dt / p.duration;
      p.x = p.startX + (p.targetX - p.startX) * Math.min(1, p.progress);
      p.y = p.startY + (p.targetY - p.startY) * Math.min(1, p.progress);

      if (p.progress >= 1) {
        this.resolveProjectileImpact(p);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private resolveProjectileImpact(p: Projectile): void {
    const opp: Faction = p.faction === 'player' ? 'enemy' : 'player';
    const hitRadius = Math.max(1.2, p.splash);
    const incomingAngle = Math.atan2(p.targetY - p.startY, p.targetX - p.startX);

    // Explosion visuals
    const sparkCount = p.splash >= 2 ? 12 : p.kind === 'railgun' || p.kind === 'plasma' ? 8 : 4;
    for (let s = 0; s < sparkCount; s++) {
      this.spawnParticle(p.targetX, p.targetY, 0.6, p.color, 'spark');
    }
    if (p.splash >= 1.4) {
      this.spawnParticle(p.targetX, p.targetY, 0.3, '#ffaa33', 'ring');
    }

    // Damage robots
    for (let i = this.robots.length - 1; i >= 0; i--) {
      const r = this.robots[i];
      if (r.faction !== opp) continue;
      const dist = Math.hypot(r.x - p.targetX, r.y - p.targetY);
      const isDirectTarget = p.targetId === r.id && dist <= r.radius + 1.8;
      if (!isDirectTarget && dist > hitRadius + r.radius) continue;

      const falloff = isDirectTarget || p.splash <= 0.5 ? 1.0 : Math.max(0.35, 1 - dist / (hitRadius + r.radius + 0.5));
      // Directional armor check: shot hitting front of robot uses frontDr, else sideDr!
      let angleDiff = Math.abs(incomingAngle + Math.PI - r.angle);
      while (angleDiff > Math.PI) angleDiff = Math.abs(angleDiff - Math.PI * 2);
      const isFrontHit = angleDiff < 1.15; // ~66 degrees half-cone
      const rawDr = isFrontHit ? r.stats.frontDr : r.stats.sideDr;
      const effectiveDr = Math.max(0, rawDr * (1 - p.armorPierce));
      const dmg = Math.max(2, p.damage * falloff * (1 - effectiveDr));

      r.hp -= dmg;
      r.hitFlash = 1.0;
      this.factions[p.faction].stats.damageDealt += dmg;

      if (r.hp <= 0) {
        this.destroyRobot(r, i);
      }
      if (p.splash <= 0.4) break;
    }

    // Damage workers
    for (let i = this.workers.length - 1; i >= 0; i--) {
      const w = this.workers[i];
      if (w.faction !== opp) continue;
      const dist = Math.hypot(w.x - p.targetX, w.y - p.targetY);
      if (p.targetId !== w.id && dist > hitRadius + w.radius) continue;
      w.hp -= p.damage * 0.85;
      w.hitFlash = 1.0;
      // Section 11: worker under fire retreats to HQ, pausing construction!
      if (w.task === 'build' || w.task === 'harvest' || w.task === 'move_to_node') {
        w.task = 'retreat';
        w.retreatTimer = 5.0;
        w.path = [];
      }
      if (w.hp <= 0) {
        for (let s = 0; s < 8; s++) this.spawnParticle(w.x, w.y, 0.8, '#ff9838', 'spark');
        this.workers.splice(i, 1);
      }
      if (p.splash <= 0.4) break;
    }

    // Damage buildings
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      if (b.faction !== opp) continue;
      const dist = Math.hypot(b.x - p.targetX, b.y - p.targetY);
      if (p.targetId !== b.id && dist > hitRadius + b.radius) continue;
      const dmg = p.damage * (p.indirect ? 1.1 : 0.92);
      b.hp -= dmg;
      b.hitFlash = 1.0;
      this.factions[p.faction].stats.damageDealt += dmg;
      if (b.hp <= 0) {
        this.destroyBuilding(b, i);
      }
      if (p.splash <= 0.4) break;
    }
  }

  private destroyRobot(r: CombatRobot, index: number): void {
    this.robots.splice(index, 1);
    this.factions[r.faction].stats.robotsLost++;
    const opp: Faction = r.faction === 'player' ? 'enemy' : 'player';
    this.factions[opp].stats.enemyDestroyed++;

    for (let s = 0; s < 14; s++) {
      this.spawnParticle(r.x, r.y, 0.9, s % 2 === 0 ? '#ff7a22' : '#ffe066', 'spark');
    }
    this.spawnParticle(r.x, r.y, 0.4, '#ff6622', 'ring');

    // Drop salvageable metal wreckage (Section 3: return metal from wreckage)
    const scrapValue = Math.max(15, Math.round(r.stats.cost.metal * 0.42));
    const nearbyWreck = this.terrain.resourceNodes.find(
      (n) => n.kind === 'wreckage' && Math.hypot(n.x - r.x, n.y - r.y) < 3.5,
    );
    if (nearbyWreck) {
      nearbyWreck.amount = Math.min(350, nearbyWreck.amount + scrapValue);
      nearbyWreck.maxAmount = Math.max(nearbyWreck.maxAmount, nearbyWreck.amount);
    } else if (this.terrain.resourceNodes.length < 36) {
      this.terrain.resourceNodes.push({
        id: this.uid('scrap'),
        kind: 'wreckage',
        x: r.x,
        y: r.y,
        amount: scrapValue,
        maxAmount: scrapValue,
        zone: 'center',
      });
    }
  }

  private destroyBuilding(b: Building, index: number): void {
    this.buildings.splice(index, 1);
    if (b.padId) {
      const pad = this.terrain.buildPads.find((p) => p.id === b.padId);
      if (pad) pad.occupiedByBuildingId = null;
    }
    for (const w of this.workers) {
      if (w.targetBuildingId === b.id) {
        w.targetBuildingId = null;
        w.task = 'idle';
      }
    }
    for (let s = 0; s < 22; s++) {
      this.spawnParticle(b.x, b.y, 1.4, s % 2 === 0 ? '#ff6a1a' : '#ffd84a', 'spark');
    }
    this.spawnParticle(b.x, b.y, 0.5, '#ff4d1a', 'ring');
    this.addEvent(b.faction, 'combat', `Destroyed: ${b.type}`);
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    color: string,
    kind: Particle['kind'],
  ): void {
    if (this.particles.length > 260) return;
    const angle = this.rng.range(0, Math.PI * 2);
    const spd = kind === 'ring' ? 0 : kind === 'heal' ? 0.6 : this.rng.range(1.2, 6.0);
    this.particles.push({
      x,
      y,
      z,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      vz: kind === 'heal' ? 2.5 : this.rng.range(1.2, 4.5),
      size: kind === 'ring' ? 0.8 : this.rng.range(2.2, 5.2),
      color,
      alpha: 1,
      life: 0,
      maxLife: kind === 'ring' ? 0.36 : kind === 'heal' ? 0.65 : this.rng.range(0.25, 0.55),
      kind,
    });
  }

  private spawnFloatingText(x: number, y: number, text: string, color: string): void {
    if (this.floatingTexts.length > 25) return;
    this.floatingTexts.push({ x, y, text, color, life: 0, maxLife: 1.1 });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z = Math.max(0, p.z + p.vz * dt);
      if (p.kind === 'spark') p.vz -= 9.5 * dt;
      if (p.kind === 'ring') p.size += dt * 11;
      p.alpha = 1 - p.life / p.maxLife;
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life += dt;
      ft.y -= dt * 1.4;
      if (ft.life >= ft.maxLife) this.floatingTexts.splice(i, 1);
    }
  }

  private checkVictory(): void {
    if (this.config.mode === 'test_stand') return;
    const playerHq = this.getHq('player');
    const enemyHq = this.getHq('enemy');
    if (!enemyHq) {
      this.winner = 'player';
      this.addEvent('system', 'combat', 'VICTORY: Enemy Command Center destroyed!');
    } else if (!playerHq) {
      this.winner = 'enemy';
      this.addEvent('system', 'combat', 'DEFEAT: Player Command Center destroyed!');
    }
  }
}

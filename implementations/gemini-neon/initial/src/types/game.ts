export type Language = 'ru' | 'en' | 'it';

export type Faction = 'player' | 'enemy';

export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'light_alloy' | 'composite' | 'heavy_frontal' | 'reactive';
export type WeaponId =
  | 'autocannon'
  | 'blaster'
  | 'long_cannon'
  | 'mortar'
  | 'plasma'
  | 'railgun';
export type DriveId = 'standard_drive' | 'turbo_drive' | 'heavy_torque';
export type ModuleId = 'none' | 'cooler' | 'capacitor' | 'radar_pod';

export type BuildingType =
  | 'hq'
  | 'power_plant'
  | 'factory'
  | 'turret'
  | 'repair_dock'
  | 'radar_tower'
  | 'forward_dropoff'
  | 'lab'
  | 'artillery_turret';

export type BuildPadZone = 'base' | 'forward' | 'north' | 'south';

export type TerrainType = 'plain' | 'forest' | 'rock' | 'swamp';

export interface ResourceCost {
  metal: number;
  components: number;
  crystals: number;
}

export interface RobotBlueprint {
  id: string;
  name: string;
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  drive: DriveId;
  module: ModuleId;
}

export interface ComputedBlueprintStats {
  valid: boolean;
  errors: string[];
  warnings: string[];
  hp: number;
  frontDr: number;
  sideDr: number;
  armorRating: number; // 0-100 display score
  firepowerRating: number; // 0-100 display score
  speedRating: number; // 0-100 display score
  dps: number;
  damage: number;
  fireRate: number;
  range: number;
  minRange: number;
  splash: number;
  armorPierce: number;
  indirect: boolean;
  needsDeploy: boolean;
  deployTime: number;
  speed: number; // tiles/sec
  accel: number;
  mass: number;
  powerUsed: number;
  powerCap: number;
  volumeUsed: number;
  volumeCap: number;
  heatCapacity: number;
  heatPerShot: number;
  coolingPerSec: number;
  overheatRatio: number; // >1 means sustained firing will overheat
  vision: number;
  clearance: number;
  swampMult: number;
  buildTime: number;
  cost: ResourceCost;
  costScore: number;
  tier: 1 | 2;
}

export type TacticalStance =
  | 'advance'
  | 'hold'
  | 'skirmish_ranged'
  | 'flank_north'
  | 'flank_south'
  | 'defend_base'
  | 'guard_workers';

export type TacticalFormation = 'line' | 'wedge' | 'screened_ranged' | 'dispersed';

export type TargetPriority = 'nearest' | 'heavy' | 'ranged' | 'workers' | 'structures';

export type PreferredRange = 'close' | 'optimal' | 'max';

export type RallyZone = 'base' | 'center' | 'north' | 'south' | 'forward';

export interface TacticalConfig {
  stance: TacticalStance;
  formation: TacticalFormation;
  targetPriority: TargetPriority;
  preferredRange: PreferredRange;
  retreatHpRatio: number; // 0..0.5
  rallyZone: RallyZone;
  focusFront: boolean;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface ResourceNode {
  id: string;
  kind: 'metal' | 'crystal' | 'wreckage';
  x: number;
  y: number;
  amount: number;
  maxAmount: number;
  zone: 'player_safe' | 'enemy_safe' | 'center' | 'north' | 'south';
}

export interface BuildPad {
  id: string;
  x: number;
  y: number;
  owner: Faction | 'neutral';
  zone: BuildPadZone;
  occupiedByBuildingId: string | null;
}

export interface Building {
  id: string;
  faction: Faction;
  type: BuildingType;
  x: number;
  y: number;
  radius: number;
  padId: string | null;
  hp: number;
  maxHp: number;
  constructed: boolean;
  buildProgress: number; // 0..1
  buildTime: number;
  costPaid: ResourceCost;
  assignedWorkerIds: string[];
  // Factory state
  queueBlueprint: RobotBlueprint | null;
  batchRemaining: number;
  batchTotal: number;
  produceProgress: number;
  // Combat/Turret state
  fireCooldown: number;
  turretAngle: number;
  // Repair dock active state
  repairingActive: boolean;
  // Visual pulse
  hitFlash: number;
}

export type WorkerTask = 'idle' | 'move_to_node' | 'harvest' | 'return_cargo' | 'build' | 'retreat';

export interface WorkerUnit {
  id: string;
  faction: Faction;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  task: WorkerTask;
  cargoKind: 'metal' | 'crystal' | null;
  cargoAmount: number;
  targetNodeId: string | null;
  targetBuildingId: string | null;
  dropoffId: string | null;
  harvestTimer: number;
  retreatTimer: number;
  path: Vec2[];
  pathIndex: number;
  stuckTimer: number;
  lastPos: Vec2;
  hitFlash: number;
}

export interface CombatRobot {
  id: string;
  faction: Faction;
  blueprint: RobotBlueprint;
  stats: ComputedBlueprintStats;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  radius: number;
  heat: number;
  overheated: boolean;
  fireCooldown: number;
  deployProgress: number; // 0..deployTime
  deployed: boolean;
  retreating: boolean;
  garrison: boolean;
  targetId: string | null;
  path: Vec2[];
  pathIndex: number;
  repathCooldown: number;
  stuckTimer: number;
  lastPos: Vec2;
  hitFlash: number;
  muzzleFlash: number;
  walkPhase: number;
}

export interface Projectile {
  id: string;
  faction: Faction;
  kind: 'bullet' | 'cannon' | 'blaster' | 'mortar' | 'plasma' | 'railgun' | 'turret';
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  targetId: string | null;
  progress: number; // 0..1
  duration: number;
  arcHeight: number;
  damage: number;
  splash: number;
  armorPierce: number;
  indirect: boolean;
  color: string;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  kind: 'spark' | 'smoke' | 'ring' | 'muzzle' | 'heal' | 'scrap';
}

export interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface FactionEconomy {
  metal: number;
  components: number;
  crystals: number;
  powerProduced: number;
  powerDemand: number;
  powerEfficiency: number; // 0.35..1.0
  metalIncomePerSec: number;
  componentsRatePerSec: number;
  crystalsIncomePerSec: number;
  crystalReserve: number;
  freeWorkerTimer: number;
  unitCap: number;
}

export interface ScoutIntel {
  lastContactTime: number | null;
  spottedRobots: number;
  spottedHeavy: number;
  spottedMedium: number;
  spottedLight: number;
  spottedRanged: number;
  spottedArtillery: number;
  spottedWorkers: number;
  spottedDesignSummary: string;
  radarActive: boolean;
  exactEnemyCount: number | null;
  exactEnemyFactoryModel: string | null;
}

export interface GameEventLog {
  time: number;
  faction: Faction | 'system';
  kind: 'info' | 'combat' | 'production' | 'agent' | 'warning';
  text: string;
}

export type GameMode = 'campaign' | 'skirmish_flat' | 'test_stand' | 'ai_vs_ai';

export interface LevelConfig {
  level: number; // 1..7, 8+ endless
  id: string;
  seed: number;
  mapStyle:
    | 'flat'
    | 'training_ground'
    | 'woodland'
    | 'marshes'
    | 'thicket'
    | 'gorge'
    | 'fortress'
    | 'last_stand'
    | 'endless';
  enemyIncomeMult: number;
  enemyAllowedChassis: ChassisId[];
  enemyGarrisonCount: number;
  enemyHqHpMult: number;
  enemyHasArtilleryTurret: boolean;
  enemySecondFactory: boolean;
  enemyDoctrine: 'balanced' | 'defensive' | 'aggressive' | 'skirmish';
  crystalsEnabled: boolean;
  labRequiredForT2: boolean;
  unlockedPlayerBuildings: BuildingType[];
  asymmetric: boolean;
}

export interface ProductionState {
  activeBlueprint: RobotBlueprint;
  pendingBlueprint: RobotBlueprint | null;
  batchSize: number;
  autoProduce: boolean;
}

export interface FactionState {
  faction: Faction;
  economy: FactionEconomy;
  production: ProductionState;
  tactics: TacticalConfig;
  intel: ScoutIntel;
  lastAiDecisionTime: number;
  stats: {
    metalHarvested: number;
    crystalsHarvested: number;
    robotsBuilt: number;
    robotsLost: number;
    enemyDestroyed: number;
    damageDealt: number;
  };
}

export interface SimulationConfig {
  mode: GameMode;
  levelConfig: LevelConfig;
  seed: number;
  playerUseRuleAi: boolean;
  enemyUseRuleAi: boolean;
  handicapDisabled?: boolean;
}

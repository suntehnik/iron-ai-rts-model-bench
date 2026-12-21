export type Lang = 'ru' | 'en' | 'it';

export type FactionId = 'player' | 'enemy';

export type TerrainType = 'open' | 'forest' | 'rock' | 'swamp';

export type ChassisId = 'light' | 'medium' | 'heavy';
export type ArmorId = 'light_plating' | 'reinforced_front' | 'heavy_composite' | 'reactive_armor';
export type WeaponId =
  | 'autocannon'
  | 'blaster'
  | 'long_cannon'
  | 'laser_beam'
  | 'artillery'
  | 'plasma_cannon'
  | 'railgun';
export type DriveId = 'standard_drive' | 'turbo_drive';
export type ModuleId = 'none' | 'heatsink' | 'power_cell' | 'radar_module' | 'repair_nanites';

export interface RobotBlueprint {
  id: string;
  name: string;
  chassis: ChassisId;
  armor: ArmorId;
  weapon: WeaponId;
  drive: DriveId;
  module: ModuleId;
}

export interface ResourceCost {
  metal: number;
  components: number;
  crystals: number;
}

export interface BlueprintStats {
  maxHp: number;
  armorPct: number;
  frontArmorPct: number;
  explosiveResistPct: number;
  damage: number;
  fireInterval: number;
  dps: number;
  range: number;
  minRange: number;
  splashRadius: number;
  armorPierce: number;
  indirectFire: boolean;
  speed: number;
  totalMass: number;
  powerUsed: number;
  powerCapacity: number;
  volumeUsed: number;
  volumeCapacity: number;
  heatPerSec: number;
  coolingPerSec: number;
  sustainedFireRatio: number;
  stabilityMargin: number;
  mustStopToFire: boolean;
  deployTime: number;
  visionRadius: number;
  clearance: number;
  swampSpeedMult: number;
  selfRepairPerSec: number;
  buildTimeSec: number;
  cost: ResourceCost;
  // Normalized 0..100 bars for HUD preview ("БРОНЯ", "МОЩЬ", "СКОРОСТЬ")
  armorScore: number;
  powerScore: number;
  speedScore: number;
}

export interface ValidationContext {
  requireCrystalsForHeavy?: boolean;
  hasLaboratory?: boolean;
  requireLabForTier2?: boolean;
  allowedChassis?: ChassisId[];
  previousCost?: ResourceCost;
  maxCostRatio?: number;
}

export interface ValidationIssue {
  code:
    | 'VOLUME_EXCEEDED'
    | 'POWER_EXCEEDED'
    | 'STABILITY_INVALID'
    | 'TIER2_REQUIRES_LAB'
    | 'CHASSIS_LOCKED'
    | 'COST_LIMIT_EXCEEDED';
  detail: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  stats: BlueprintStats;
  warnings: string[];
}

export type PostureType = 'advance' | 'hold' | 'harass' | 'retreat';
export type FormationType = 'wall' | 'spread' | 'spearhead';
export type EngagementRangeType = 'close' | 'optimal' | 'max_kite';
export type TargetPriorityType = 'nearest' | 'weakest' | 'heavy_first' | 'harvesters' | 'buildings';
export type LaneId = 'north' | 'center' | 'south';

export interface TacticalPlan {
  posture: PostureType;
  formation: FormationType;
  engagementRange: EngagementRangeType;
  targetPriority: TargetPriorityType;
  retreatHpThreshold: number; // 0 .. 0.6
  protectHarvesters: boolean;
  focusLane: LaneId;
}

export type BuildingType =
  | 'hq'
  | 'power_plant'
  | 'factory'
  | 'turret'
  | 'repair_dock'
  | 'radar_tower'
  | 'forward_depot'
  | 'laboratory'
  | 'artillery_turret';

export type PadZone = 'base' | 'forward' | 'north' | 'south';

export interface BuildingPad {
  id: string;
  factionHint: FactionId | 'neutral';
  zone: PadZone;
  x: number;
  y: number;
  occupiedById: string | null;
}

export interface BuildingEntity {
  id: string;
  faction: FactionId;
  type: BuildingType;
  padId: string | null;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  isScaffold: boolean;
  buildProgress: number; // 0..buildTimeSec
  buildTimeSec: number;
  desiredBuilders: 1 | 2;
  assignedBuilderIds: string[];
  costPaid: ResourceCost;
  fireCooldown: number;
  // Factory state
  batchProgress: number;
  batchAssembledCount: number;
  batchUnitPaid: boolean;
  batchTargetCount: number;
  activeBlueprint: RobotBlueprint;
}

export type ResourceKind = 'metal' | 'crystal';

export interface ResourceNode {
  id: string;
  kind: ResourceKind;
  x: number;
  y: number;
  amount: number;
  maxAmount: number;
}

export interface WreckageEntity {
  id: string;
  x: number;
  y: number;
  metal: number;
  ttl: number;
}

export type HarvesterTask = 'gather_metal' | 'gather_crystal' | 'gather_wreck' | 'return' | 'build' | 'flee';

export interface HarvesterEntity {
  id: string;
  faction: FactionId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  hp: number;
  maxHp: number;
  carryKind: ResourceKind;
  carryAmount: number;
  carryCap: number;
  task: HarvesterTask;
  targetId: string | null;
  fleeTimer: number;
  gatherTimer: number;
  path: Array<{ x: number; y: number }>;
  pathRefreshTimer: number;
  stuckTimer: number;
  lastX: number;
  lastY: number;
}

export interface CombatUnitEntity {
  id: string;
  faction: FactionId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  blueprint: RobotBlueprint;
  stats: BlueprintStats;
  fireCooldown: number;
  heat: number;
  overheatedTimer: number;
  deployTimer: number;
  isGarrison: boolean;
  homeX: number;
  homeY: number;
  retreating: boolean;
  outOfCombatTimer: number;
  targetId: string | null;
  path: Array<{ x: number; y: number }>;
  pathRefreshTimer: number;
  stuckTimer: number;
  lastX: number;
  lastY: number;
}

export interface ProjectileEntity {
  id: string;
  faction: FactionId;
  weapon: WeaponId | 'turret_gun' | 'artillery_turret_gun';
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  targetId: string | null;
  speed: number;
  progress: number; // 0..1
  damage: number;
  armorPierce: number;
  splashRadius: number;
  indirect: boolean;
  isBeam: boolean;
  ttl: number;
}

export interface VisualEffect {
  id: string;
  kind: 'explosion' | 'muzzle' | 'spark' | 'heal' | 'weld' | 'overheat';
  x: number;
  y: number;
  radius: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export interface FactionEconomy {
  metal: number;
  components: number;
  crystals: number;
  crystalReserve: number;
  powerSupply: number;
  powerDemand: number;
  powerEfficiency: number;
  batchSize: number;
  currentBlueprint: RobotBlueprint;
  pendingProposal: BlueprintProposal | null;
  tacticalPlan: TacticalPlan;
  emergencyHarvesterTimer: number;
  incomeMultiplier: number;
  totalMetalGathered: number;
  unitsProduced: number;
  unitsLost: number;
}

export interface BlueprintProposal {
  instruction: string;
  proposedBlueprint: RobotBlueprint;
  validation: ValidationResult;
  prevStats: BlueprintStats;
  nextStats: BlueprintStats;
  explanation: string;
  isCompromise: boolean;
  conflictReason?: string;
  batchSize?: number;
}

export interface FogIntelSummary {
  spottedEnemyCombatCount: number;
  spottedEnemyHarvesters: number;
  spottedEnemyBuildings: number;
  dominantEnemyChassis: ChassisId | 'unknown';
  dominantEnemyWeapon: WeaponId | 'unknown';
  lastContactSecAgo: number | null;
  hasRadarIntel: boolean;
  exactEnemyArmyCount?: number;
  enemyFactoryBlueprint?: RobotBlueprint;
}

export type GameMode = 'prototype_flat' | 'campaign' | 'ai_vs_ai';

export interface CampaignLevelConfig {
  level: number;
  id: string;
  seed: number;
  mode: GameMode;
  mapStyle:
    | 'flat_arena'
    | 'edge_groves'
    | 'three_corridors'
    | 'central_swamp'
    | 'dense_forest_crystals'
    | 'rock_gorge_gate'
    | 'fortress_wall'
    | 'asymmetric_ridge'
    | 'endless_procedural';
  fogEnabled: boolean;
  crystalsEnabled: boolean;
  builderConstructionEnabled: boolean;
  requireLabForTier2: boolean;
  unlockedBuildings: BuildingType[];
  enemyAllowedChassis: ChassisId[];
  enemyIncomeMultiplier: number;
  enemyGarrisonCount: number;
  enemyHqHpMultiplier: number;
  enemyStartsWithArtilleryTurret: boolean;
  enemyStartsWithSecondFactory: boolean;
  enemyDoctrine: 'balanced' | 'scout_swarm' | 'corridor_push' | 'swamp_flank' | 'crystal_tech' | 'defensive_gate' | 'fortress_artillery' | 'aggressive_assault';
  asymmetricFavorEnemy: boolean;
}

export interface MapGrid {
  width: number;
  height: number;
  terrain: TerrainType[]; // length width * height
  clearance: Uint8Array; // distance in cells to nearest obstacle (forest/rock/edge)
  summaryLine: Record<Lang, string>;
}

export interface GameEventLog {
  timeSec: number;
  faction: FactionId | 'system';
  code: string;
  text: string;
}

export interface GameState {
  tick: number;
  timeSec: number;
  paused: boolean;
  speedMultiplier: 1 | 2 | 4;
  winner: FactionId | null;
  config: CampaignLevelConfig;
  map: MapGrid;
  pads: BuildingPad[];
  resources: ResourceNode[];
  wreckage: WreckageEntity[];
  buildings: BuildingEntity[];
  harvesters: HarvesterEntity[];
  units: CombatUnitEntity[];
  projectiles: ProjectileEntity[];
  effects: VisualEffect[];
  factions: Record<FactionId, FactionEconomy>;
  // Fog grids per faction: 0 = unexplored, 1 = explored (dimmed), 2 = currently visible
  fog: Record<FactionId, Uint8Array>;
  intel: Record<FactionId, FogIntelSummary>;
  lastContactTime: Record<FactionId, number | null>;
  events: GameEventLog[];
}

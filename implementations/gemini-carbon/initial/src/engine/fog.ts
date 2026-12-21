import { BUILDING_CATALOG } from './catalog.ts';
import { MAP_HEIGHT, MAP_WIDTH } from './map.ts';
import type {
  ChassisId,
  FactionId,
  FogIntelSummary,
  GameState,
  MapGrid,
  WeaponId,
} from './types.ts';

function idx(x: number, y: number): number {
  return y * MAP_WIDTH + x;
}

export function hasLineOfSight(
  map: MapGrid,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const tx = Math.floor(x1);
  const ty = Math.floor(y1);

  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  while (true) {
    if (cx >= 0 && cx < MAP_WIDTH && cy >= 0 && cy < MAP_HEIGHT) {
      const isStart = cx === Math.floor(x0) && cy === Math.floor(y0);
      if (!isStart && map.terrain[idx(cx, cy)] === 'forest') {
        return false;
      }
    }
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return true;
}

export function isPointVisibleToFaction(
  state: GameState,
  faction: FactionId,
  x: number,
  y: number
): boolean {
  if (!state.config.fogEnabled) return true;
  const gx = Math.max(0, Math.min(MAP_WIDTH - 1, Math.floor(x)));
  const gy = Math.max(0, Math.min(MAP_HEIGHT - 1, Math.floor(y)));
  return state.fog[faction][idx(gx, gy)] === 2;
}

export function updateFogAndIntel(state: GameState): void {
  const factions: FactionId[] = ['player', 'enemy'];

  for (const faction of factions) {
    const grid = state.fog[faction];
    if (!state.config.fogEnabled) {
      grid.fill(2);
    } else {
      // Downgrade currently visible (2) to explored (1)
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === 2) grid[i] = 1;
      }

      const observers: Array<{ x: number; y: number; r: number }> = [];
      for (const b of state.buildings) {
        if (b.faction !== faction || b.hp <= 0) continue;
        const r = b.isScaffold ? 10 : BUILDING_CATALOG[b.type].vision;
        observers.push({ x: b.x, y: b.y, r });
      }
      for (const h of state.harvesters) {
        if (h.faction !== faction || h.hp <= 0) continue;
        observers.push({ x: h.x, y: h.y, r: 16 });
      }
      for (const u of state.units) {
        if (u.faction !== faction || u.hp <= 0) continue;
        observers.push({ x: u.x, y: u.y, r: u.stats.visionRadius });
      }

      for (const obs of observers) {
        const minX = Math.max(0, Math.floor(obs.x - obs.r));
        const maxX = Math.min(MAP_WIDTH - 1, Math.ceil(obs.x + obs.r));
        const minY = Math.max(0, Math.floor(obs.y - obs.r));
        const maxY = Math.min(MAP_HEIGHT - 1, Math.ceil(obs.y + obs.r));
        const r2 = obs.r * obs.r;

        for (let cy = minY; cy <= maxY; cy++) {
          for (let cx = minX; cx <= maxX; cx++) {
            const cellIdx = idx(cx, cy);
            if (grid[cellIdx] === 2) continue;
            const dx = cx + 0.5 - obs.x;
            const dy = cy + 0.5 - obs.y;
            if (dx * dx + dy * dy <= r2) {
              if (hasLineOfSight(state.map, obs.x, obs.y, cx + 0.5, cy + 0.5)) {
                grid[cellIdx] = 2;
              }
            }
          }
        }
      }
    }

    // Build spotted intel summary for agents & rule AI
    const opp: FactionId = faction === 'player' ? 'enemy' : 'player';
    let spottedCombat = 0;
    let spottedHarv = 0;
    let spottedBldg = 0;
    const chassisCount: Record<ChassisId, number> = { light: 0, medium: 0, heavy: 0 };
    const weaponCount: Partial<Record<WeaponId, number>> = {};

    for (const u of state.units) {
      if (u.faction !== opp || u.hp <= 0) continue;
      if (isPointVisibleToFaction(state, faction, u.x, u.y)) {
        spottedCombat++;
        chassisCount[u.blueprint.chassis]++;
        weaponCount[u.blueprint.weapon] = (weaponCount[u.blueprint.weapon] || 0) + 1;
      }
    }
    for (const h of state.harvesters) {
      if (h.faction !== opp || h.hp <= 0) continue;
      if (isPointVisibleToFaction(state, faction, h.x, h.y)) {
        spottedHarv++;
      }
    }
    for (const b of state.buildings) {
      if (b.faction !== opp || b.hp <= 0) continue;
      if (isPointVisibleToFaction(state, faction, b.x, b.y)) {
        spottedBldg++;
      }
    }

    if (spottedCombat > 0 || spottedHarv > 0) {
      state.lastContactTime[faction] = state.timeSec;
    }

    let dominantChassis: ChassisId | 'unknown' = 'unknown';
    let bestCh = 0;
    for (const k of ['light', 'medium', 'heavy'] as ChassisId[]) {
      if (chassisCount[k] > bestCh) {
        bestCh = chassisCount[k];
        dominantChassis = k;
      }
    }

    let dominantWeapon: WeaponId | 'unknown' = 'unknown';
    let bestWp = 0;
    for (const [k, cnt] of Object.entries(weaponCount)) {
      if ((cnt || 0) > bestWp) {
        bestWp = cnt || 0;
        dominantWeapon = k as WeaponId;
      }
    }

    const hasRadarTower = state.buildings.some(
      (b) =>
        b.faction === faction &&
        !b.isScaffold &&
        b.hp > 0 &&
        b.type === 'radar_tower' &&
        state.factions[faction].powerEfficiency >= 0.5
    );

    const oppFactory = state.buildings.find(
      (b) => b.faction === opp && !b.isScaffold && b.hp > 0 && b.type === 'factory'
    );
    const totalOppUnits = state.units.filter((u) => u.faction === opp && u.hp > 0).length;

    const lastContact = state.lastContactTime[faction];
    const summary: FogIntelSummary = {
      spottedEnemyCombatCount: spottedCombat,
      spottedEnemyHarvesters: spottedHarv,
      spottedEnemyBuildings: spottedBldg,
      dominantEnemyChassis: dominantChassis,
      dominantEnemyWeapon: dominantWeapon,
      lastContactSecAgo: lastContact !== null ? Math.round(state.timeSec - lastContact) : null,
      hasRadarIntel: hasRadarTower,
    };

    if (hasRadarTower) {
      summary.exactEnemyArmyCount = totalOppUnits;
      summary.enemyFactoryBlueprint = oppFactory
        ? { ...oppFactory.activeBlueprint }
        : { ...state.factions[opp].currentBlueprint };
    }

    state.intel[faction] = summary;
  }
}

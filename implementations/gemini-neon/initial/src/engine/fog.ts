import type { Building, CombatRobot, Faction, ScoutIntel, WorkerUnit } from '../types/game.ts';
import { BUILDING_CATALOG } from './catalog.ts';
import { MAP_HEIGHT, MAP_WIDTH, TerrainMap } from './terrain.ts';

export class FogOfWar {
  readonly width = MAP_WIDTH;
  readonly height = MAP_HEIGHT;
  // 0 = unseen, 1 = explored (shrouded), 2 = visible now
  readonly playerGrid = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);
  readonly enemyGrid = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);

  reset(): void {
    this.playerGrid.fill(0);
    this.enemyGrid.fill(0);
  }

  getGrid(faction: Faction): Uint8Array {
    return faction === 'player' ? this.playerGrid : this.enemyGrid;
  }

  isVisible(faction: Faction, x: number, y: number): boolean {
    const ix = Math.max(0, Math.min(this.width - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(this.height - 1, Math.floor(y)));
    return this.getGrid(faction)[iy * this.width + ix] === 2;
  }

  isExplored(faction: Faction, x: number, y: number): boolean {
    const ix = Math.max(0, Math.min(this.width - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(this.height - 1, Math.floor(y)));
    return this.getGrid(faction)[iy * this.width + ix] >= 1;
  }

  update(
    terrain: TerrainMap,
    buildings: Building[],
    robots: CombatRobot[],
    workers: WorkerUnit[],
    revealAll = false,
  ): void {
    if (revealAll) {
      this.playerGrid.fill(2);
      this.enemyGrid.fill(2);
      return;
    }

    this.demoteVisible(this.playerGrid);
    this.demoteVisible(this.enemyGrid);

    const revealCircle = (grid: Uint8Array, cx: number, cy: number, radius: number) => {
      const minX = Math.max(0, Math.floor(cx - radius));
      const maxX = Math.min(this.width - 1, Math.ceil(cx + radius));
      const minY = Math.max(0, Math.floor(cy - radius));
      const maxY = Math.min(this.height - 1, Math.ceil(cy + radius));
      const r2 = radius * radius;
      const scx = Math.floor(cx);
      const scy = Math.floor(cy);

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const dx = x - cx;
          const dy = y - cy;
          if (dx * dx + dy * dy > r2) continue;
          const idx = y * this.width + x;
          if (grid[idx] === 2) continue;
          if (terrain.hasLineOfSight(scx, scy, x, y)) {
            grid[idx] = 2;
          }
        }
      }
    };

    for (const b of buildings) {
      const grid = this.getGrid(b.faction);
      const spec = BUILDING_CATALOG[b.type];
      const vision = b.constructed ? spec.vision : 10;
      revealCircle(grid, b.x, b.y, vision);
    }

    for (const r of robots) {
      revealCircle(this.getGrid(r.faction), r.x, r.y, r.stats.vision);
    }

    for (const w of workers) {
      revealCircle(this.getGrid(w.faction), w.x, w.y, 14);
    }
  }

  private demoteVisible(grid: Uint8Array): void {
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === 2) grid[i] = 1;
    }
  }

  computeIntelFor(
    faction: Faction,
    time: number,
    prevIntel: ScoutIntel,
    buildings: Building[],
    robots: CombatRobot[],
    workers: WorkerUnit[],
    enemyActiveBlueprintSummary: string,
  ): ScoutIntel {
    const opp: Faction = faction === 'player' ? 'enemy' : 'player';
    const hasRadar = buildings.some(
      (b) => b.faction === faction && b.type === 'radar_tower' && b.constructed,
    );

    let spottedRobots = 0;
    let spottedHeavy = 0;
    let spottedMedium = 0;
    let spottedLight = 0;
    let spottedRanged = 0;
    let spottedArtillery = 0;
    let spottedWorkers = 0;
    let latestDesign = prevIntel.spottedDesignSummary;

    for (const r of robots) {
      if (r.faction !== opp) continue;
      if (!this.isVisible(faction, r.x, r.y)) continue;
      spottedRobots++;
      if (r.blueprint.chassis === 'heavy') spottedHeavy++;
      else if (r.blueprint.chassis === 'medium') spottedMedium++;
      else spottedLight++;
      if (r.stats.range >= 15) spottedRanged++;
      if (r.stats.indirect) spottedArtillery++;
      latestDesign = `${r.blueprint.chassis}/${r.blueprint.armor}/${r.blueprint.weapon}`;
    }

    for (const w of workers) {
      if (w.faction !== opp) continue;
      if (this.isVisible(faction, w.x, w.y)) spottedWorkers++;
    }

    const totalEnemyRobots = robots.filter((r) => r.faction === opp).length;
    const anyContact = spottedRobots > 0 || spottedWorkers > 0;

    return {
      lastContactTime: anyContact ? time : prevIntel.lastContactTime,
      spottedRobots: anyContact ? spottedRobots : prevIntel.spottedRobots,
      spottedHeavy: anyContact ? spottedHeavy : prevIntel.spottedHeavy,
      spottedMedium: anyContact ? spottedMedium : prevIntel.spottedMedium,
      spottedLight: anyContact ? spottedLight : prevIntel.spottedLight,
      spottedRanged: anyContact ? spottedRanged : prevIntel.spottedRanged,
      spottedArtillery: anyContact ? spottedArtillery : prevIntel.spottedArtillery,
      spottedWorkers: anyContact ? spottedWorkers : prevIntel.spottedWorkers,
      spottedDesignSummary: latestDesign,
      radarActive: hasRadar,
      exactEnemyCount: hasRadar ? totalEnemyRobots : null,
      exactEnemyFactoryModel: hasRadar ? enemyActiveBlueprintSummary : null,
    };
  }
}

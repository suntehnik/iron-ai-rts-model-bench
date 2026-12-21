// Deterministic RTS simulation: economy, construction, production, pathfinding,
// fog of war, combat and the rules-based enemy commander.
import {
  WORLD_W as W, WORLD_H as H, TEAM_IDS, HQ_POS, PART_CATALOG, PART_KINDS, BUILDING_CATALOG,
  DEFAULT_DESIGN, getLevel, isPlayerBuildingAvailable, enemyVanguardConfig, enemyGarrisonConfig,
  zeroCost, addCost, COST_KEYS, BUILD_ORDER,
} from './data.js';
import {
  NCELLS, T_PLAIN, T_FOREST, T_ROCK, T_SWAMP, generateTerrain, idxOf, inBounds, mulberry32,
  terrainAt, findPath, smoothPath, moveClear, losClear, isMoveTerrain,
} from './mapgen.js';
import { computeStats } from './stats.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const round1 = (v) => Math.round(v * 10) / 10;

const HQ_HP = 1150;
const UNIT_CAP = 80;

export const BUILDING_RUNTIME = {
  hq: { radius: 4.9, armor: 30, vision: 24, nameKey: 'building.hq' },
  factory: { radius: 3.5, armor: 14, vision: 18 },
  generator: { radius: 2.8, armor: 8, vision: 18 },
  turret: { radius: 2.4, armor: 10, vision: 18 },
  repair: { radius: 2.6, armor: 8, vision: 18 },
  radar: { radius: 2.4, armor: 6, vision: 40 },
  forward: { radius: 2.4, armor: 8, vision: 18 },
  lab: { radius: 2.7, armor: 10, vision: 18 },
  artillery: { radius: 2.6, armor: 8, vision: 18 },
};

export class Game {
  constructor(levelNumber, opts = {}) {
    this.levelNumber = Math.max(1, Math.floor(levelNumber || 1));
    this.level = getLevel(this.levelNumber);
    this.terrain = generateTerrain(this.level);
    this.grid = this.terrain.grid;
    this.nodes = this.terrain.nodes.map((n) => ({ ...n, max: n.amount, dead: false }));
    this.pads = {
      player: this.terrain.basePads.player.map((p) => ({ ...p, occupied: null })),
      enemy: this.terrain.basePads.enemy.map((p) => ({ ...p, occupied: null })),
    };
    this.forwardPads = this.terrain.forwardPads.map((p) => ({ ...p, occupied: null, team: null }));
    this.crystalsActive = this.level.id >= 4;
    this.blocked = new Uint8Array(NCELLS);
    this.units = [];
    this.buildings = [];
    this.entityMap = new Map();
    this.events = [];
    this.toasts = [];
    this.nextId = 1;
    this.time = 0;
    this.over = false;
    this.winner = null;
    this.fogDisabled = false;
    this._visTimer = 0;
    this._aiTimer = this.level.id <= 3 ? 1.5 : 4.0;
    this._stanceTimer = 0;
    this._autoAssignTimer = 0;
    this._sepTimer = 0;
    this.rng = mulberry32((this.level.seed || 1) * 7919 + 23);
    this.timeScale = 1;
    this.teams = {
      player: this._makeTeam('player'),
      enemy: this._makeTeam('enemy'),
    };
    this._setup();
  }

  _makeTeam(id) {
    const L = this.level.id;
    const enemy = id === 'enemy';
    const startMetal = enemy ? 130 + L * 9 : 480;
    const startComp = enemy ? 45 + L * 4 : 95;
    const startCrystal = this.crystalsActive ? (enemy ? 25 + L * 4 : 42) : 0;
    return {
      id,
      resources: { metal: startMetal, comp: startComp, crystal: startCrystal },
      incomeMul: enemy ? this.level.enemyIncome : 1,
      design: { ...DEFAULT_DESIGN },
      blueprintStats: null,
      queue: [],
      jobSeq: 1,
      stance: 'advance',
      focus: null,
      crystalReserve: this.crystalsActive ? 35 : 0,
      buildings: [],
      vis: new Uint8Array(NCELLS),
      explored: new Uint8Array(NCELLS),
      power: { cap: 70, demand: 0, eff: 1, shop: false, activeFactories: 0, activeRepairs: 0, overload: false },
      gathererTimer: 0,
      aiTimer: 0.6,
      aiBuildIndex: 0,
      aiPushTimer: enemy ? 12 : 0,
      aiLastCount: 0,
      stats: {
        metalMined: 0, crystalMined: 0, unitsBuilt: 0, unitsLost: 0, kills: 0,
        buildingsBuilt: 0, buildingsLost: 0, metalSpent: 0, compSpent: 0, crystalSpent: 0,
        scrap: 0, queued: 0, queuedGatherers: 0,
      },
    };
  }

  _setup() {
    const L = this.level;
    for (const teamId of TEAM_IDS) {
      const hq = HQ_POS[teamId];
      this.addBuilding(teamId, 'hq', hq.x, hq.y, { built: true });
      const pad0 = this.pads[teamId][0];
      this.addBuilding(teamId, 'factory', pad0.x, pad0.y, { built: true, pad: pad0 });
      const pad1 = this.pads[teamId][1];
      this.addBuilding(teamId, 'generator', pad1.x, pad1.y, { built: true, pad: pad1 });
    }
    this._setupEnemyPrebuilt();

    // Current blueprints.
    this.teams.player.design = { ...DEFAULT_DESIGN };
    this.teams.player.blueprintStats = computeStats(this.teams.player.design, this.catalogOpts('player')).stats;
    this.teams.enemy.design = { ...L.enemyBuilds[0] };
    this.teams.enemy.blueprintStats = computeStats(this.teams.enemy.design, this.catalogOpts('enemy')).stats;

    // Starting gatherers (standard three per side).
    for (const teamId of ['player', 'enemy']) {
      const dir = teamId === 'player' ? 1 : -1;
      const hx = HQ_POS[teamId].x;
      const spots = [[hx - 6.2 * dir, 28.2], [hx - 7.2 * dir, 31.5], [hx - 5.4 * dir, 34.2]];
      for (const [x, y] of spots) {
        const g = this.spawnUnit(teamId, { ...DEFAULT_DESIGN }, x, y, { role: 'gatherer' });
        g.state = 'idle';
      }
    }
    // Player vanguard.
    this.spawnUnit('player', { ...DEFAULT_DESIGN }, 40.2, 28.6, { vanguard: true });
    this.spawnUnit('player', { ...DEFAULT_DESIGN }, 40.2, 31.4, { vanguard: true });
    // Enemy vanguard + garrison.
    const vc = enemyVanguardConfig(L);
    this.spawnUnit('enemy', vc, 59.8, 29.2, { vanguard: true });
    if (L.id >= 2) this.spawnUnit('enemy', vc, 59.8, 31.4, { vanguard: true });
    const gc = enemyGarrisonConfig(L);
    const garrisonSpots = [[82.8, 25.6], [82.8, 35.2], [78.8, 33.0], [84.8, 31.3], [78.6, 26.8], [81.5, 39.0]];
    for (let i = 0; i < L.garrison; i++) {
      const [gx, gy] = garrisonSpots[i % garrisonSpots.length];
      this.spawnUnit('enemy', gc, gx, gy, { garrison: true });
    }
    this._initTeamState();
    if (L.aiMode === 'defensive') { this.teams.enemy.stance = 'defend'; this.teams.enemy.aiPushTimer = 0; }
    this.recomputeVisibilityForAll();
    this._computePower();
  }

  _setupEnemyPrebuilt() {
    const L = this.level;
    const id = L.id;
    const ep = this.pads.enemy;
    const placePad = (i, type) => {
      const p = ep[i];
      if (p && !p.occupied) this.addBuilding('enemy', type, p.x, p.y, { built: true, pad: p });
    };
    if (id >= 4) placePad(2, 'generator');
    if (id >= 5) placePad(3, 'generator');
    if (id >= 6 && !L.enemySecondFactory) placePad(4, 'generator');
    if (L.enemySecondFactory) placePad(4, 'factory');
    if (id >= 6) placePad(5, 'lab');
    if (id >= 4) placePad(6, 'radar');
    if (id >= 3) placePad(7, 'repair');
    if (id >= 2) this.addBuilding('enemy', 'turret', 80.6, 23.2, { built: true });
    if (id >= 4) this.addBuilding('enemy', 'turret', 80.6, 36.8, { built: true });
    if (id >= 6) {
      this.addBuilding('enemy', 'artillery', 95.4, 22.4, { built: true });
      this.addBuilding('enemy', 'artillery', 95.4, 37.6, { built: true });
    }
    if (id >= 5) {
      const fp = this.forwardPads.find((p) => p.side === 'enemy' && !p.occupied);
      if (fp) {
        fp.team = 'enemy';
        this.addBuilding('enemy', 'forward', fp.x, fp.y, { built: true, pad: fp, forwardPad: true });
      }
    }
  }

  _initTeamState() {
    for (const teamId of ['player', 'enemy']) {
      const t = this.teams[teamId];
      for (const u of this.units) if (u.team === teamId && u.role === 'gatherer') u.state = 'idle';
    }
  }

  // ---------------------------------------------------------------- helpers
  catalogOpts(teamId, hasLabOverride = null) {
    const team = this.teams[teamId];
    const hasLab = hasLabOverride != null ? hasLabOverride : !!(team && team.buildings.some((b) => b.built && !b.dead && b.type === 'lab'));
    return { level: this.level, teamId, hasLab };
  }

  emit(type, payload = {}) {
    this.events.push({ type, ...payload });
  }

  toast(key, vars = {}, kind = 'info') {
    this.toasts.push({ key, vars, kind, t: this.time });
    if (this.toasts.length > 40) this.toasts.shift();
  }

  drainEvents() {
    const e = this.events; this.events = []; return e;
  }

  drainToasts() {
    const t = this.toasts; this.toasts = []; return t;
  }

  entity(id) {
    return id ? this.entityMap.get(id) : null;
  }

  hq(teamId) {
    return this.buildings.find((b) => b.team === teamId && b.type === 'hq' && !b.dead) || null;
  }

  factoryCount(teamId) {
    return this.buildings.filter((b) => b.team === teamId && b.type === 'factory' && b.built && !b.dead).length;
  }

  _blockCircle(x, y, r, val) {
    for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(H - 1, Math.ceil(y + r)); yy++) {
      for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(W - 1, Math.ceil(x + r)); xx++) {
        if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) <= r) this.blocked[yy * W + xx] = val;
      }
    }
  }

  addBuilding(teamId, type, x, y, opts = {}) {
    const team = this.teams[teamId];
    const def = type === 'hq' ? { hp: HQ_HP, buildTime: 1, cost: zeroCost(), powerUse: 0 } : BUILDING_CATALOG[type];
    const rt = BUILDING_RUNTIME[type];
    if (!def || !rt) throw new Error('Unknown building ' + type);
    const built = opts.built !== false;
    const maxHp = type === 'hq'
      ? Math.round(HQ_HP * (teamId === 'enemy' ? this.level.hqMul : 1))
      : def.hp;
    const b = {
      id: 'b' + (this.nextId++), kind: 'building', team: teamId, type, x, y, radius: rt.radius, armor: rt.armor,
      built, dead: false, hp: built ? maxHp : Math.round(maxHp * 0.35), maxHp,
      buildProgress: built ? 1 : 0, buildTime: def.buildTime || 1, builtAt: this.time,
      cooldown: 0, targetId: null, retarget: 0, angle: teamId === 'player' ? 0 : Math.PI,
      workers: [], desiredWorkers: 1, padId: opts.pad ? opts.pad.id : null, forwardPad: !!opts.forwardPad,
      hitFlash: 0, working: false, aimAngle: teamId === 'player' ? 0 : Math.PI, muzzle: 0, wheel: 0,
      _blocked: true,
    };
    this._blockCircle(x, y, rt.radius * (type === 'hq' ? 0.8 : 0.78), 1);
    if (opts.pad) { opts.pad.occupied = b.id; opts.pad.team = teamId; }
    this.buildings.push(b);
    team.buildings.push(b);
    this.entityMap.set(b.id, b);
    return b;
  }

  spawnUnit(teamId, config, x, y, opts = {}) {
    const team = this.teams[teamId];
    const role = opts.role || 'combat';
    const res = computeStats(config, this.catalogOpts(teamId, true));
    const stats = res.stats || computeStats(DEFAULT_DESIGN, this.catalogOpts(teamId, true)).stats;
    const maxHp = role === 'gatherer' ? 85 : stats.hp;
    // Snap spawn to a free cell if necessary.
    let sx = clamp(x, 1.5, W - 1.5), sy = clamp(y, 1.5, H - 1.5);
    if (!this._cellFree(Math.floor(sx), Math.floor(sy))) {
      const nf = this._nearestFreeCell(Math.floor(sx), Math.floor(sy));
      if (nf) { sx = nf.x + 0.5; sy = nf.y + 0.5; }
    }
    const u = {
      id: 'u' + (this.nextId++), kind: 'unit', team: teamId, role,
      x: sx, y: sy, radius: role === 'gatherer' ? 0.7 : (stats.chassis === 'heavy' ? 1.25 : stats.chassis === 'medium' ? 1.05 : 0.9),
      config: { ...config }, stats, hp: maxHp, maxHp, dead: false, hitFlash: 0,
      cooldown: this.rng() * 0.4, heat: 0, overheated: 0, targetId: null, retarget: this.rng() * 0.25,
      vision: role === 'gatherer' ? 20 : stats.vision,
      vanguard: !!opts.vanguard, garrison: !!opts.garrison,
      laneY: clamp(sy, 14, 46), moveAngle: teamId === 'player' ? 0 : Math.PI, moving: false,
      speedBase: role === 'gatherer' ? 7.8 : stats.speed,
      path: null, pathIdx: 0, pathGoal: null, repathTimer: 0, stuckTimer: 0, lastX: sx, lastY: sy,
      // gatherer state
      state: opts.state || 'idle', nodeId: null, cargo: 0, cargoType: 'metal', miningTimer: 0,
      buildId: null, fleeReturn: null, homeX: role === 'gatherer' ? HQ_POS[teamId].x : sx, homeY: role === 'gatherer' ? HQ_POS[teamId].y : sy,
      bob: this.rng() * Math.PI * 2, bornAt: this.time, kills: 0, muzzle: 0, shieldFlash: 0,
    };
    this.units.push(u);
    this.entityMap.set(u.id, u);
    if (opts.silent !== true) this.emit('spawn', { x: sx, y: sy, team: teamId, role, config: u.config, id: u.id });
    return u;
  }

  _cellFree(cx, cy) {
    if (!inBounds(cx, cy)) return false;
    const i = cy * W + cx;
    const t = this.grid[i];
    return t !== T_FOREST && t !== T_ROCK && !this.blocked[i];
  }

  _nearestFreeCell(cx, cy, maxR = 8) {
    if (this._cellFree(cx, cy)) return { x: cx, y: cy };
    for (let r = 1; r <= maxR; r++) {
      let best = null, bestD = Infinity;
      for (let yy = Math.max(0, cy - r); yy <= Math.min(H - 1, cy + r); yy++) {
        for (let xx = Math.max(0, cx - r); xx <= Math.min(W - 1, cx + r); xx++) {
          if (Math.max(Math.abs(xx - cx), Math.abs(yy - cy)) !== r) continue;
          if (!this._cellFree(xx, yy)) continue;
          const d = Math.hypot(xx - cx, yy - cy);
          if (d < bestD) { bestD = d; best = { x: xx, y: yy }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  _nearestFreePoint(x, y, maxR = 8) {
    const c = this._nearestFreeCell(Math.floor(x), Math.floor(y), maxR);
    return c ? { x: c.x + 0.5, y: c.y + 0.5 } : { x, y };
  }

  // Terrain modifiers for a unit standing at x,y.
  _terrainSpeedMul(x, y) {
    const t = terrainAt(this.grid, x, y);
    return t === T_SWAMP ? 0.5 : 1;
  }
  _unitSpeed(u) {
    let mul = this._terrainSpeedMul(u.x, u.y);
    if (u.role === 'gatherer') {
      mul *= 1; // gatherers use their light chassis speed baseline
    } else if (u.config.chassis === 'heavy' && terrainAt(this.grid, u.x, u.y) === T_SWAMP) {
      mul = 0.4;
    }
    if (u.overheated > 0) mul *= 0.86;
    return u.speedBase * mul;
  }

  // ------------------------------------------------------------ visibility
  recomputeVisibilityForAll() {
    for (const teamId of TEAM_IDS) this.recomputeVisibility(teamId);
  }

  recomputeVisibility(teamId) {
    const team = this.teams[teamId];
    if (this.fogDisabled) {
      team.vis.fill(2); team.explored.fill(1); return;
    }
    const seen = new Uint8Array(NCELLS);
    const sources = [];
    for (const u of this.units) {
      if (u.team !== teamId || u.dead) continue;
      sources.push({ x: u.x, y: u.y, r: u.vision });
    }
    for (const b of team.buildings) {
      if (b.dead || !b.built) continue;
      const rt = BUILDING_RUNTIME[b.type];
      let r = b.type === 'radar' ? 40 : b.type === 'hq' ? 24 : 18;
      sources.push({ x: b.x, y: b.y, r });
    }
    for (const s of sources) {
      const rays = s.r > 24 ? 156 : 112;
      const step = s.r > 30 ? 0.55 : 0.48;
      const sx = Math.floor(s.x), sy = Math.floor(s.y);
      if (inBounds(sx, sy)) seen[sy * W + sx] = 1;
      for (let k = 0; k < rays; k++) {
        const a = (k / rays) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        for (let d = 0.4; d <= s.r; d += step) {
          const xx = s.x + ca * d, yy = s.y + sa * d;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) break;
          const cx = xx | 0, cy = yy | 0;
          const i = cy * W + cx;
          seen[i] = 1;
          if (this.grid[i] === T_FOREST) break;
        }
      }
    }
    for (let i = 0; i < NCELLS; i++) {
      if (seen[i]) { team.vis[i] = 2; team.explored[i] = 1; }
      else team.vis[i] = team.explored[i] ? 1 : 0;
    }
  }

  // True when teamId has line of sight and range to the point from any own unit/building.
  canSeePoint(teamId, x, y) {
    if (this.fogDisabled) return true;
    const cx = x | 0, cy = y | 0;
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return false;
    const team = this.teams[teamId];
    if (team.vis[cy * W + cx] === 2) return true;
    for (const u of this.units) {
      if (u.team !== teamId || u.dead) continue;
      if (dist(u.x, u.y, x, y) <= u.vision && losClear(this.grid, u.x, u.y, x, y)) return true;
    }
    for (const b of team.buildings) {
      if (b.dead || !b.built) continue;
      const r = b.type === 'radar' ? 40 : b.type === 'hq' ? 24 : 18;
      if (dist(b.x, b.y, x, y) <= r && losClear(this.grid, b.x, b.y, x, y)) return true;
    }
    return false;
  }

  isVisibleTo(teamId, entity) {
    if (!entity) return false;
    if (entity.kind === 'building') return true; // terrain and buildings are always known
    return this.canSeePoint(teamId, entity.x, entity.y);
  }

  // ---------------------------------------------------------------- power
  _computePower() {
    for (const teamId of TEAM_IDS) {
      const team = this.teams[teamId];
      let cap = 70, demand = 0;
      let genCount = 0, factoryCount = 0, turretCount = 0, radarCount = 0, labCount = 0, artilleryCount = 0, forwardCount = 0;
      const repairs = [];
      for (const b of team.buildings) {
        if (b.dead || !b.built) continue;
        switch (b.type) {
          case 'generator': genCount++; break;
          case 'factory': factoryCount++; break;
          case 'turret': turretCount++; break;
          case 'radar': radarCount++; break;
          case 'lab': labCount++; break;
          case 'artillery': artilleryCount++; break;
          case 'forward': forwardCount++; break;
          case 'repair': repairs.push(b); break;
          default: break;
        }
      }
      cap += genCount * BUILDING_CATALOG.generator.powerCap;
      const activeFactories = Math.min(factoryCount, team.queue.length);
      const activeRepairs = [];
      for (const r of repairs) {
        let active = false;
        for (const u of this.units) {
          if (u.team !== teamId || u.dead) continue;
          if (u.hp < u.maxHp - 0.5 && dist(u.x, u.y, r.x, r.y) <= BUILDING_CATALOG.repair.healRadius) { active = true; break; }
        }
        r._repairActive = active;
        if (active) activeRepairs.push(r);
      }
      const shop = team.resources.metal >= 2 && team.resources.comp < 150 && !!this.hq(teamId);
      demand += activeFactories * BUILDING_CATALOG.factory.powerUse;
      demand += turretCount * BUILDING_CATALOG.turret.powerUse;
      demand += radarCount * BUILDING_CATALOG.radar.powerUse;
      demand += labCount * BUILDING_CATALOG.lab.powerUse;
      demand += artilleryCount * BUILDING_CATALOG.artillery.powerUse;
      demand += forwardCount * BUILDING_CATALOG.forward.powerUse;
      demand += activeRepairs.length * BUILDING_CATALOG.repair.powerUse;
      if (shop) demand += 10;
      const eff = demand > cap ? clamp(cap / demand, 0.25, 1) : 1;
      team.power = {
        cap, demand, eff, shop, activeFactories, activeRepairs: activeRepairs.length,
        overload: demand > cap, factoryCount, genCount,
      };
      for (const b of repairs) b.working = !!b._repairActive;
    }
  }

  // --------------------------------------------------------- worker helpers
  _nearestDropoff(teamId, x, y) {
    let best = null, bestD = Infinity;
    const hq = this.hq(teamId);
    if (hq) { const d = dist(x, y, hq.x, hq.y); best = { x: hq.x, y: hq.y, id: hq.id, isHQ: true }; bestD = d; }
    for (const b of this.buildings) {
      if (b.team !== teamId || b.dead || !b.built || b.type !== 'forward') continue;
      const d = dist(x, y, b.x, b.y);
      if (d < bestD - 1.0) { best = { x: b.x, y: b.y, id: b.id, isHQ: false }; bestD = d; }
    }
    return best;
  }

  _assignWorker(b) {
    const teamId = b.team;
    const gatherers = this.units.filter((u) => u.team === teamId && u.role === 'gatherer' && !u.dead);
    if (!gatherers.length) return false;
    const assigned = new Set();
    for (const other of this.buildings) {
      if (other === b || other.built || other.dead || other.team !== teamId) continue;
      for (const id of other.workers) assigned.add(id);
    }
    // Only free gatherers can be assigned; never steal a worker from another site
    // (the old site would keep a stale id and stall). If everybody is busy, the
    // site waits and gets filled after the other crew finishes or a free gatherer appears.
    const cands = gatherers.filter((g) => !b.workers.includes(g.id) && !assigned.has(g.id) && !(g.state === 'building' && g.buildId && g.buildId !== b.id));
    if (!cands.length) return false;
    cands.sort((a, c) => {
      const sa = (assigned.has(a.id) ? 250 : 0) + dist(a.x, a.y, b.x, b.y) + a.cargo * 0.75;
      const sc = (assigned.has(c.id) ? 250 : 0) + dist(c.x, c.y, b.x, b.y) + c.cargo * 0.75;
      return sa - sc;
    });
    const g = cands[0];
    b.workers.push(g.id);
    if (g.state === 'building' && g.buildId && g.buildId !== b.id) {
      // Should not happen for unassigned workers; keep safety.
    }
    g.state = 'building';
    g.buildId = b.id;
    g.fleeReturn = null;
    g.path = null; g.pathGoal = null; g.nodeId = null;
    return true;
  }

  _cleanWorkers(b) {
    if (!b.workers || !b.workers.length) return;
    b.workers = b.workers.filter((id) => {
      const u = this.entity(id);
      return u && !u.dead && u.role === 'gatherer';
    });
  }

  queueGatherer(teamId, opts = {}) {
    const team = this.teams[teamId];
    const cost = 55;
    const alive = this.units.filter((u) => u.team === teamId && u.role === 'gatherer' && !u.dead).length;
    if (alive >= 8) return { ok: false, error: 'gatherer_cap' };
    if (!this.hq(teamId)) return { ok: false, error: 'no_hq' };
    if (!opts.free && team.resources.metal < cost) return { ok: false, error: 'resources', missing: { metal: cost - team.resources.metal } };
    if (!opts.free) team.resources.metal -= cost;
    const hq = this.hq(teamId);
    const dir = teamId === 'player' ? -1 : 1;
    const ang = this.rng() * Math.PI * 2;
    const g = this.spawnUnit(teamId, { ...DEFAULT_DESIGN }, hq.x + dir * (6 + this.rng() * 1.5), hq.y + (-4 + this.rng() * 8), { role: 'gatherer', state: 'idle', silent: true });
    g.path = null;
    team.stats.queuedGatherers++;
    this.emit('spawn', { x: g.x, y: g.y, team: teamId, role: 'gatherer', config: g.config, id: g.id });
    return { ok: true, unit: g };
  }

  // ---------------------------------------------------------- construction
  _findPad(teamId, type, placePref) {
    const def = BUILDING_CATALOG[type];
    const base = this.pads[teamId].filter((p) => !p.occupied && p.role === 'any').map((p) => ({ pad: p, forward: false }));
    const fwd = this.forwardPads.filter((p) => p.side === teamId && !p.occupied).map((p) => ({ pad: p, forward: true }));
    let cands = [];
    if (def.pad === 'forward') cands = fwd.slice();
    else if (def.pad === 'base') cands = base.slice();
    else cands = base.concat(fwd);
    if (!cands.length) return null;
    const pref = (placePref || '').toLowerCase();
    const hx = teamId === 'player' ? 16 : 84;
    // Distance from the HQ measured towards the front line: lower is closer to the front.
    const frontScore = (p) => (p.pad.x - hx) * (teamId === 'player' ? -1 : 1);
    const centerY = (p) => Math.abs(p.pad.y - 30);
    if (pref === 'forward' || pref === 'передовой' || pref === 'передовая' || pref === 'avanti') {
      cands.sort((a, b) => Number(b.forward) - Number(a.forward) || (a.forward ? centerY(a) - centerY(b) : frontScore(a) - frontScore(b)) || centerY(a) - centerY(b));
    } else if (pref === 'base' || pref === 'база' || pref === 'у базы' || pref === 'base') {
      if (def.pad === 'any') cands.sort((a, b) => Number(a.forward) - Number(b.forward) || frontScore(a) - frontScore(b) || centerY(a) - centerY(b));
      else cands.sort((a, b) => dist(a.pad.x, a.pad.y, hx, 30) - dist(b.pad.x, b.pad.y, hx, 30));
    } else if (pref === 'north' || pref === 'север' || pref === 'севере' || pref === 'nord') {
      cands.sort((a, b) => a.pad.y - b.pad.y || Number(a.forward) - Number(b.forward));
    } else if (pref === 'south' || pref === 'юг' || pref === 'юге' || pref === 'sud') {
      cands.sort((a, b) => b.pad.y - a.pad.y || Number(a.forward) - Number(b.forward));
    } else {
      // Default: defensive buildings go to the pads closest to the front line
      // (a turret behind the HQ would be useless), economy buildings stay near the HQ.
      if (def.pad === 'any') {
        cands.sort((a, b) => Number(a.forward) - Number(b.forward) || frontScore(a) - frontScore(b) || centerY(a) - centerY(b));
      } else {
        cands.sort((a, b) => dist(a.pad.x, a.pad.y, hx, 30) - dist(b.pad.x, b.pad.y, hx, 30));
      }
    }
    return cands[0];
  }

  orderBuild(teamId, type, opts = {}) {
    const def = BUILDING_CATALOG[type];
    const team = this.teams[teamId];
    if (!def) return { ok: false, error: 'unknown_building' };
    const levelAllows = this.level.playerBuildings.includes(type);
    if (teamId === 'player' && !levelAllows) return { ok: false, error: 'not_available' };
    if (def.requiresLab && !team.buildings.some((b) => b.built && !b.dead && b.type === 'lab')) {
      return { ok: false, error: 'lab_required' };
    }
    if (def.maxCount) {
      const cnt = team.buildings.filter((b) => !b.dead && b.type === type).length;
      if (cnt >= def.maxCount) return { ok: false, error: 'max_count' };
    }
    const active = team.buildings.filter((b) => !b.dead && !b.built).length;
    if (active >= 2) return { ok: false, error: 'too_many_builds' };
    for (const k of COST_KEYS) {
      const need = (def.cost[k] || 0) - team.resources[k];
      if (need > 0.0001) return { ok: false, error: 'resources', missing: { [k]: Math.ceil(need) } };
    }
    const found = this._findPad(teamId, type, opts.place);
    if (!found) return { ok: false, error: 'pad_full' };
    // Pay at order time.
    let spent = 0;
    for (const k of COST_KEYS) {
      const c = def.cost[k] || 0;
      team.resources[k] -= c;
      if (k === 'metal') team.stats.metalSpent += c;
      if (k === 'comp') team.stats.compSpent += c;
      if (k === 'crystal') team.stats.crystalSpent += c;
    }
    const b = this.addBuilding(teamId, type, found.pad.x, found.pad.y, {
      built: false, pad: found.pad, forwardPad: found.forward,
    });
    b.desiredWorkers = clamp(Math.round(Number(opts.workers) || 1), 1, 2);
    b.placePref = opts.place || null;
    for (let i = 0; i < b.desiredWorkers; i++) this._assignWorker(b);
    this.emit('buildStart', { x: b.x, y: b.y, team: teamId, building: type, id: b.id });
    if (!opts.silent && teamId === 'player') this.toast('toast.buildStarted', { building: 'building.' + type, x: Math.round(b.x), y: Math.round(b.y) }, 'info');
    return { ok: true, building: b, workers: b.workers.length };
  }

  cancelConstruction(buildingId, teamId = 'player') {
    const b = this.entity(buildingId);
    if (!b || b.kind !== 'building' || b.built || b.dead || b.team !== teamId) return { ok: false, error: 'not_found' };
    const def = BUILDING_CATALOG[b.type];
    const team = this.teams[teamId];
    const refund = {};
    for (const k of COST_KEYS) {
      const c = def ? (def.cost[k] || 0) : 0;
      refund[k] = Math.floor(c * 0.75);
      if (refund[k] > 0) team.resources[k] += refund[k];
    }
    for (const id of b.workers) {
      const g = this.entity(id);
      if (g && !g.dead && g.buildId === b.id) { g.state = 'idle'; g.buildId = null; g.fleeReturn = null; g.path = null; }
    }
    this._removeBuilding(b);
    this.emit('buildCancel', { x: b.x, y: b.y, team: teamId });
    return { ok: true, refund, buildingId };
  }

  _removeBuilding(b) {
    if (b.dead && b._removed) return;
    b._removed = true; b.dead = true;
    if (b._blocked) { this._blockCircle(b.x, b.y, b.radius * (b.type === 'hq' ? 0.8 : 0.78), 0); b._blocked = false; }
    // Free the pad.
    if (b.padId) {
      for (const p of this.pads[b.team]) if (p.occupied === b.id) p.occupied = null;
      for (const p of this.forwardPads) if (p.occupied === b.id) { p.occupied = null; p.team = null; }
    }
    const ti = this.buildings.indexOf(b); if (ti >= 0) this.buildings.splice(ti, 1);
    const team = this.teams[b.team];
    const tj = team.buildings.indexOf(b); if (tj >= 0) team.buildings.splice(tj, 1);
    this.entityMap.delete(b.id);
    // Release workers.
    for (const id of (b.workers || [])) {
      const g = this.entity(id);
      if (g && !g.dead && g.buildId === b.id) { g.state = 'flee'; g.fleeReturn = null; g.buildId = null; g.path = null; }
    }
    b.workers = [];
  }

  _assignMissingWorkers() {
    for (const b of this.buildings) {
      if (b.built || b.dead) continue;
      this._cleanWorkers(b);
      while (b.workers.length < b.desiredWorkers) {
        if (!this._assignWorker(b)) break;
      }
    }
  }

  _updateConstruction(dt) {
    for (const b of this.buildings.slice()) {
      if (b.built || b.dead) continue;
      const team = this.teams[b.team];
      let crew = 0;
      for (const id of b.workers) {
        const g = this.entity(id);
        if (g && !g.dead && g.state === 'building' && g.buildId === b.id && dist(g.x, g.y, b.x, b.y) <= 3.9) crew++;
      }
      b._crew = crew;
      if (crew > 0) {
        const rate = crew >= 2 ? 1.6 : 1.0;
        b.buildProgress = clamp(b.buildProgress + (dt * rate) / b.buildTime, 0, 1);
        b.working = true;
        if (b.buildProgress >= 1 - 1e-6) this._completeBuilding(b, team);
      } else {
        b.working = false;
      }
    }
  }

  _completeBuilding(b, team) {
    b.built = true; b.buildProgress = 1; b.hp = b.maxHp; b.builtAt = this.time; b.working = false;
    team.stats.buildingsBuilt++;
    for (const id of (b.workers || [])) {
      const g = this.entity(id);
      if (g && !g.dead && g.buildId === b.id) {
        // The worker delivers the cargo it was holding after construction.
        if (g.cargo > 0.01) {
          if (g.cargoType === 'crystal') { team.resources.crystal += g.cargo; team.stats.crystalMined += g.cargo; }
          else { team.resources.metal += g.cargo; team.stats.metalMined += g.cargo; }
          this.emit('deposit', { x: b.x, y: b.y, team: b.team, type: g.cargoType, amount: Math.round(g.cargo) });
          g.cargo = 0;
        }
        if (g.state === 'building' || g.state === 'flee') {
          if (g.state === 'building') { g.state = 'idle'; g.path = null; }
          g.buildId = null; g.fleeReturn = null;
        }
      }
    }
    b.workers = [];
    this.emit('buildComplete', { x: b.x, y: b.y, team: b.team, building: b.type, id: b.id });
    if (b.team === 'player') {
      this.toast('toast.buildDone', { building: 'building.' + b.type }, 'good');
    }
  }

  // ----------------------------------------------------------- production
  queueBatch(teamId, config, count = 1, opts = {}) {
    const team = this.teams[teamId];
    const n = Math.max(1, Math.min(12, Math.floor(count || 1)));
    const teamUnits = this.units.filter((u) => u.team === teamId && !u.dead).length;
    if (teamUnits + team.queue.length + n > UNIT_CAP) return { ok: false, error: 'pop_full', room: Math.max(0, UNIT_CAP - teamUnits - team.queue.length) };
    if (team.queue.length + n > 28) return { ok: false, error: 'queue_full' };
    const res = computeStats(config, this.catalogOpts(teamId));
    if (!res.ok) return { ok: false, error: 'invalid_design', errors: res.errors, details: res };
    const stats = res.stats;
    const total = zeroCost();
    for (const k of COST_KEYS) total[k] = (stats.cost[k] || 0) * n;
    if (!opts.free) {
      const missing = {};
      let lack = false;
      for (const k of COST_KEYS) {
        const need = total[k] - team.resources[k];
        if (need > 0.001) { missing[k] = Math.ceil(need); lack = true; }
      }
      if (lack) return { ok: false, error: 'resources', missing, cost: total };
    } else {
      // Enemy AI still pays; free is only for debugging.
    }
    if (!opts.free) {
      for (const k of COST_KEYS) {
        team.resources[k] -= total[k];
        if (k === 'metal') team.stats.metalSpent += total[k];
        if (k === 'comp') team.stats.compSpent += total[k];
        if (k === 'crystal') team.stats.crystalSpent += total[k];
      }
    }
    const batchId = 'batch' + (team.jobSeq++);
    const jobs = [];
    for (let i = 0; i < n; i++) {
      const job = {
        id: batchId + '_' + i, batchId, index: i, count: n, config: { ...config }, stats,
        progress: 0, time: stats.buildTime, queuedAt: this.time,
      };
      team.queue.push(job); jobs.push(job);
    }
    team.design = { ...config };
    team.blueprintStats = stats;
    team.stats.queued += n;
    this.emit('queued', { team: teamId, batchId, count: n, x: 0, y: 0 });
    if (teamId === 'player' && !opts.silent) {
      this.toast('toast.queued', { count: n }, 'info');
    }
    const f = Math.max(1, this.factoryCount(teamId) || 1);
    return { ok: true, batchId, jobs, cost: total, totalTime: (n * stats.buildTime) / f, stats };
  }

  _processProduction(dt) {
    for (const teamId of TEAM_IDS) {
      const team = this.teams[teamId];
      const factories = this.factoryCount(teamId);
      if (!factories || !team.queue.length) continue;
      const eff = team.power.eff;
      const slots = Math.min(factories, team.queue.length);
      const done = [];
      for (let i = 0; i < slots; i++) {
        const job = team.queue[i];
        job.progress += dt * eff;
        team.stats.productionTime = (team.stats.productionTime || 0);
        if (job.progress >= job.time) done.push(job);
      }
      if (done.length) {
        team.queue = team.queue.filter((j) => !done.includes(j));
        for (const job of done) this._produceUnitFromJob(teamId, job);
      }
    }
  }

  _produceUnitFromJob(teamId, job) {
    const team = this.teams[teamId];
    const facs = this.buildings.filter((b) => b.team === teamId && b.type === 'factory' && b.built && !b.dead);
    if (!facs.length) {
      // Should not happen; requeue at front.
      job.progress = job.time - 0.01; team.queue.unshift(job); return;
    }
    const fac = facs[(team.stats.unitsBuilt || 0) % facs.length];
    const side = teamId === 'player' ? 1 : -1;
    const laneOff = (this.rng() - 0.5) * 5;
    let pt = this._nearestFreePoint(fac.x + side * (fac.radius + 2.0), fac.y + laneOff, 8);
    const u = this.spawnUnit(teamId, job.config, pt.x, pt.y, { role: 'combat', silent: true });
    u.stats = job.stats; u.maxHp = job.stats.hp; u.hp = u.maxHp; u.speedBase = job.stats.speed;
    u.vision = job.stats.vision; u.radius = job.stats.chassis === 'heavy' ? 1.25 : job.stats.chassis === 'medium' ? 1.05 : 0.9;
    u.laneY = clamp(pt.y, 14, 46);
    u.vanguard = false; u.garrison = false;
    team.stats.unitsBuilt++;
    this.emit('spawn', { x: u.x, y: u.y, team: teamId, role: 'combat', config: u.config, id: u.id, fromFactory: true });
    this.emit('unitProduced', { team: teamId, x: u.x, y: u.y, id: u.id, config: u.config });
  }

  // ------------------------------------------------------------- gatherers
  _chooseNode(g, team) {
    const aliveNodes = this.nodes.filter((n) => !n.dead && n.amount > 0.01);
    if (!aliveNodes.length) { g.state = 'idle'; g.nodeId = null; return null; }
    let metalNodes = aliveNodes.filter((n) => n.type === 'metal');
    let crystalNodes = aliveNodes.filter((n) => n.type === 'crystal');
    const carriedCrystal = this.units.reduce((s, u) => s + (u.team === team.id && u.role === 'gatherer' && u.cargoType === 'crystal' ? u.cargo : 0), 0);
    const wantCrystal = crystalNodes.length > 0 && team.crystalReserve > 0 && (team.resources.crystal + carriedCrystal < team.crystalReserve - 0.01);
    let cands;
    if (wantCrystal) cands = crystalNodes;
    else if (metalNodes.length) cands = metalNodes;
    else cands = crystalNodes;
    let best = null, bestScore = Infinity;
    for (const n of cands) {
      const drop = this._nearestDropoff(team.id, n.x, n.y);
      const dropD = drop ? dist(n.x, n.y, drop.x, drop.y) : 0;
      const trip = dist(g.x, g.y, n.x, n.y) + dropD;
      const assigned = this.units.filter((u) => u !== g && u.team === team.id && u.role === 'gatherer' && u.nodeId === n.id && (u.state === 'toNode' || u.state === 'mining')).length;
      const score = trip + assigned * 7 + (n.type === 'crystal' ? 4 : 0);
      if (score < bestScore) { bestScore = score; best = n; }
    }
    if (!best) { g.state = 'idle'; g.nodeId = null; return null; }
    g.nodeId = best.id;
    g.cargoType = best.type;
    g.state = 'toNode';
    g.path = null; g.pathGoal = null; g.nodeRetry = 0;
    return best;
  }

  _nearestThreat(teamId, x, y, radius) {
    let best = null, bestD = radius;
    for (const u of this.units) {
      if (u.team === teamId || u.dead || u.role !== 'combat') continue;
      const d = dist(x, y, u.x, u.y) - 1.5;
      if (d < bestD) { bestD = d; best = u; }
    }
    for (const b of this.buildings) {
      if (b.team === teamId || b.dead || !b.built) continue;
      if (b.type !== 'turret' && b.type !== 'artillery') continue;
      const range = b.type === 'turret' ? BUILDING_CATALOG.turret.range : BUILDING_CATALOG.artillery.range;
      const d = dist(x, y, b.x, b.y) - range;
      if (d < bestD && d < 3) { bestD = d; best = b; }
    }
    return best;
  }

  _updateGatherer(g, team, dt) {
    // Building is handled as a gatherer state; check threat first.
    if (g.state === 'building') {
      const b = this.entity(g.buildId);
      if (!b || b.dead || b.built) {
        if (g.state === 'building') { g.state = 'idle'; g.buildId = null; g.path = null; }
      } else {
        const threat = this._nearestThreat(team.id, g.x, g.y, 7.0);
        if (threat) {
          g.fleeReturn = 'building';
          g.state = 'flee'; g.path = null; g.pathGoal = null;
          return;
        }
        if (dist(g.x, g.y, b.x, b.y) > 3.3) {
          this._moveUnitToward(g, b.x, b.y, 3.0, dt);
        } else {
          g.moving = false; g.path = null;
          // Face the scaffold.
          g.moveAngle = Math.atan2(b.y - g.y, b.x - g.x);
        }
        return;
      }
    }
    if (g.state === 'flee') {
      const hq = this.hq(team.id);
      const threat = this._nearestThreat(team.id, g.x, g.y, 10.0);
      if (threat && hq) {
        if (dist(g.x, g.y, hq.x, hq.y) > 4.75) this._moveUnitToward(g, hq.x, hq.y, 4.45, dt);
        else { g.moving = false; g.path = null; }
        return;
      }
      // Threat is gone: resume building, or deliver cargo and mine again.
      if (g.fleeReturn === 'building' && g.buildId) {
        const b = this.entity(g.buildId);
        if (b && !b.dead && !b.built) { g.state = 'building'; g.fleeReturn = null; g.path = null; return; }
      }
      g.fleeReturn = null; g.buildId = null;
      g.state = g.cargo > 0.01 ? 'toBase' : 'idle';
      g.path = null;
      return;
    }
    // Any other gatherer state: flee when an enemy combat unit comes close.
    const threat = this._nearestThreat(team.id, g.x, g.y, 7.0);
    if (threat) {
      g.state = 'flee'; g.fleeReturn = null; g.path = null; g.pathGoal = null;
      return;
    }
    if (g.state === 'idle') {
      if (g.cargo > 0.01) { g.state = 'toBase'; g.path = null; return; }
      if (!this._chooseNode(g, team)) return;
    }
    if (g.state === 'toNode') {
      const node = this.nodes.find((n) => n.id === g.nodeId);
      if (!node || node.dead || node.amount <= 0.01) { g.path = null; if (!this._chooseNode(g, team)) return; }
      const d = dist(g.x, g.y, node.x, node.y);
      if (d <= 2.35) {
        g.state = 'mining'; g.miningTimer = 0; g.moving = false; g.path = null;
        g.moveAngle = Math.atan2(node.y - g.y, node.x - g.x);
        return;
      }
      const ok = this._moveUnitToward(g, node.x, node.y, 2.05, dt);
      if (ok === 'blocked') {
        g.nodeRetry = (g.nodeRetry || 0) + dt;
        if (g.nodeRetry > 3) { g.path = null; g.nodeRetry = 0; this._chooseNode(g, team); }
      }
      return;
    }
    if (g.state === 'mining') {
      const node = this.nodes.find((n) => n.id === g.nodeId);
      if (!node || node.dead || node.amount <= 0.001) {
        g.state = g.cargo > 0.01 ? 'toBase' : 'idle'; g.path = null; return;
      }
      const cap = g.cargoType === 'crystal' ? 25 : 15;
      const rate = (g.cargoType === 'crystal' ? 2.5 : 5) * team.incomeMul;
      const take = Math.min(rate * dt, node.amount, Math.max(0, cap - g.cargo));
      if (take > 0) {
        node.amount -= take; g.cargo += take; g.miningTimer += dt;
        if (g.miningTimer > 0.42) {
          g.miningTimer = 0;
          this.emit('mine', { x: node.x, y: node.y, team: team.id, type: node.type, workerX: g.x, workerY: g.y });
        }
      }
      if (g.cargo >= cap - 0.01 || node.amount <= 0.001) {
        if (node.amount <= 0.001) { node.amount = 0; node.dead = true; this.emit('nodeDepleted', { x: node.x, y: node.y, nodeType: node.type }); }
        g.state = 'toBase'; g.path = null; g.pathGoal = null;
      }
      return;
    }
    if (g.state === 'toBase') {
      const drop = this._nearestDropoff(team.id, g.x, g.y);
      if (!drop) { g.moving = false; return; }
      const dropStop = drop.isHQ ? 4.55 : 2.95;
      if (dist(g.x, g.y, drop.x, drop.y) <= dropStop + 0.55) {
        g.moving = false; g.path = null;
        if (g.cargo > 0.01) {
          if (g.cargoType === 'crystal') { team.resources.crystal += g.cargo; team.stats.crystalMined += g.cargo; }
          else { team.resources.metal += g.cargo; team.stats.metalMined += g.cargo; }
          this.emit('deposit', { x: g.x, y: g.y, team: team.id, type: g.cargoType, amount: Math.round(g.cargo), dropX: drop.x, dropY: drop.y });
          g.cargo = 0;
        }
        g.state = 'idle'; g.nodeId = null;
      } else {
        this._moveUnitToward(g, drop.x, drop.y, dropStop, dt);
      }
      return;
    }
  }

  // --------------------------------------------------------------- movement
  _moveUnitToward(u, gx, gy, stopDist, dt) {
    const totalD = dist(u.x, u.y, gx, gy);
    if (totalD <= stopDist + 0.03) { u.moving = false; u.path = null; return true; }
    const ux = (gx - u.x) / totalD, uy = (gy - u.y) / totalD;
    const reach = Math.max(0, stopDist - 0.04);
    const gpX = gx - ux * Math.min(reach, totalD - 0.01), gpY = gy - uy * Math.min(reach, totalD - 0.01);
    const speed = this._unitSpeed(u);
    // Stuck detection.
    if (u.moving && dist(u.x, u.y, u.lastX, u.lastY) < 0.008) {
      u.stuckTimer += dt;
      if (u.stuckTimer > 1.1) { u.path = null; u.pathGoal = null; u.repathTimer = 0; u.stuckTimer = 0; }
    } else u.stuckTimer = 0;
    u.lastX = u.x; u.lastY = u.y;

    if (moveClear(this.grid, this.blocked, u.x, u.y, gpX, gpY)) {
      u.path = null; u.pathGoal = null;
      const d = dist(u.x, u.y, gpX, gpY);
      const step = Math.min(speed * dt, d);
      if (d > 0.0001) {
        u.x += ((gpX - u.x) / d) * step; u.y += ((gpY - u.y) / d) * step;
        u.moveAngle = Math.atan2(gpY - u.y + (uy * 0.0001), gpX - u.x + (ux * 0.0001));
        u.moveAngle = Math.atan2(uy, ux);
        u.moving = step > 0;
      }
      return dist(u.x, u.y, gx, gy) <= stopDist + 0.06;
    }

    u.repathTimer -= dt;
    const goalMoved = !u.pathGoal || dist(u.pathGoal.x, u.pathGoal.y, gpX, gpY) > 2.4;
    const pathDone = !u.path || u.pathIdx >= u.path.length;
    if (pathDone || goalMoved || u.repathTimer <= 0) {
      const heavy = u.role === 'combat' && u.config && u.config.chassis === 'heavy';
      const raw = findPath(this.grid, this.blocked, Math.floor(u.x), Math.floor(u.y), Math.floor(gpX), Math.floor(gpY), heavy);
      if (raw && raw.length) {
        u.path = smoothPath(this.grid, this.blocked, u.x, u.y, raw);
        u.pathIdx = 0; u.pathGoal = { x: gpX, y: gpY };
        u.repathTimer = 0.95 + this.rng() * 0.35;
      } else {
        u.path = null; u.repathTimer = 0.65;
        const nx = u.x + ux * speed * dt * 0.45, ny = u.y + uy * speed * dt * 0.45;
        if (this._cellFree(Math.floor(nx), Math.floor(ny))) { u.x = nx; u.y = ny; u.moving = true; u.moveAngle = Math.atan2(uy, ux); }
        return 'blocked';
      }
    }
    let wp = u.path && u.path[Math.min(u.pathIdx, u.path.length - 1)];
    while (wp && u.pathIdx < u.path.length - 1 && dist(u.x, u.y, wp.x, wp.y) < 0.62) {
      u.pathIdx++; wp = u.path[u.pathIdx];
    }
    if (!wp) { u.path = null; return false; }
    const dx = wp.x - u.x, dy = wp.y - u.y, dd = Math.hypot(dx, dy) || 1;
    const step = Math.min(speed * dt, dd);
    const nx = u.x + (dx / dd) * step, ny = u.y + (dy / dd) * step;
    if (this._cellFree(Math.floor(nx), Math.floor(ny))) {
      u.x = nx; u.y = ny; u.moving = true; u.moveAngle = Math.atan2(dy, dx);
    } else {
      u.path = null; u.pathGoal = null; u.repathTimer = 0; return 'blocked';
    }
    if (u.pathIdx >= u.path.length - 1 && dist(u.x, u.y, gpX, gpY) < 0.85) u.path = null;
    return false;
  }

  // ----------------------------------------------------------- combat logic
  _stanceFor(u, team) {
    if (u.garrison) return 'garrison';
    if (team.id === 'enemy' && u.vanguard && team.stance !== 'retreat') return 'advance';
    return team.stance || 'advance';
  }

  _chooseTarget(u, team) {
    const stance = this._stanceFor(u, team);
    const focus = team.focus;
    const acqR = u.garrison ? 14 : (stance === 'ranged' ? Math.max(u.stats.range + 1.5, u.vision * 0.86) : u.vision);
    const anchor = u.garrison ? HQ_POS[team.id]
      : stance === 'defend' ? { x: HQ_POS[team.id].x + (team.id === 'player' ? 11 : -11), y: 30 } : null;
    const leash = u.garrison ? 13 : 19;
    let best = null, bestScore = Infinity;

    for (const e of this.units) {
      if (e.team === team.id || e.dead) continue;
      const d = dist(u.x, u.y, e.x, e.y);
      if (d > acqR + 1.0) continue;
      if (anchor && dist(e.x, e.y, anchor.x, anchor.y) > leash) continue;
      if (!this.canSeePoint(team.id, e.x, e.y)) continue;
      let score = d;
      if (focus === 'gatherers' && e.role === 'gatherer') score -= 32;
      else if (stance === 'hunt' && e.role === 'gatherer') score -= 26;
      else if (e.role === 'gatherer') score += 7;
      else if (stance === 'ranged' && e.role === 'combat') score -= 3;
      if (e.role === 'gatherer' && e.cargo > 5) score -= 2;
      if (e.hp < e.maxHp * 0.35) score -= 2.5;
      if (!u.stats.brace && !losClear(this.grid, u.x, u.y, e.x, e.y)) score += 6;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    for (const b of this.buildings) {
      if (b.team === team.id || b.dead) continue;
      const d = dist(u.x, u.y, b.x, b.y) - b.radius * 0.5;
      if (d > acqR + (b.type === 'hq' ? 2.5 : 0)) continue;
      if (anchor && dist(b.x, b.y, anchor.x, anchor.y) > leash + 3) continue;
      const isHq = b.type === 'hq';
      let score = d + 13;
      if (focus === 'hq' || focus === 'buildings') score -= isHq ? 30 : 8;
      else if (isHq) score -= 4;
      // Avoid wasting long-range shells on a distant scaffold if its HQ is nearby.
      if (!b.built) score += 6;
      if (score < bestScore) { bestScore = score; best = b; }
    }
    return best;
  }

  _targetValid(team, u, target) {
    if (!target || target.dead) return false;
    if (target.kind === 'unit') return this.canSeePoint(team.id, target.x, target.y);
    return true;
  }

  _tryFire(u, target, team) {
    if (!target || target.dead || u.cooldown > 0 || u.overheated > 0) return false;
    const targetDist = dist(u.x, u.y, target.x, target.y);
    const reach = u.stats.range + (target.radius || 0) * 0.45;
    if (targetDist > reach + 0.05) return false;
    if (u.stats.minRange && targetDist < u.stats.minRange) return false;
    if (!losClear(this.grid, u.x, u.y, target.x, target.y)) return false;
    u.cooldown = u.stats.fireInterval;
    u.muzzle = 0.13;
    u.moveAngle = Math.atan2(target.y - u.y, target.x - u.x);
    u.heat += u.stats.heatPerShot;
    if (u.heat >= 100) {
      u.heat = 100; u.overheated = 2.2;
      this.emit('overheat', { x: u.x, y: u.y, team: u.team, id: u.id });
    }
    this.emit('shot', {
      team: u.team, x: u.x, y: u.y, tx: target.x, ty: target.y,
      projectile: u.stats.projectile, kind: 'unit', sourceId: u.id, targetId: target.id,
    });
    const damage = u.stats.dps * u.stats.fireInterval;
    this._dealDamage(target, damage, {
      team: u.team, source: u, projectile: u.stats.projectile, pierce: u.stats.pierce,
    });
    return true;
  }

  _dealDamage(target, raw, opts) {
    if (!target || target.dead) return;
    let effArmor = target.kind === 'unit' ? target.stats.armor : (target.armor || 0);
    if (opts.pierce) effArmor *= 1 - opts.pierce;
    let dmg = raw * (1 - effArmor / (effArmor + 60));
    if (target.kind === 'unit' && target.stats.blastResist && (opts.projectile === 'heavy_shell' || opts.projectile === 'plasma' || opts.projectile === 'artillery')) {
      dmg *= 1 - target.stats.blastResist;
    }
    dmg = Math.max(1, dmg);
    target.hp -= dmg;
    target.hitFlash = 0.13;
    target.lastAttacker = opts.team;
    const lethal = target.hp <= 0;
    this.emit('hit', {
      x: target.x, y: target.y, team: opts.team, targetTeam: target.team, kind: target.kind,
      amount: Math.round(dmg), projectile: opts.projectile || 'shell', lethal, targetId: target.id,
    });
    if (lethal) this._killEntity(target, opts);
  }

  _killEntity(target, opts) {
    if (target.dead) return;
    target.hp = 0; target.dead = true;
    const team = this.teams[target.team];
    const kt = opts && opts.team ? this.teams[opts.team] : null;
    if (kt && kt.id !== target.team) kt.stats.kills++;
    if (target.kind === 'unit') {
      team.stats.unitsLost++;
      let scrap = 0;
      if (target.role === 'gatherer') {
        this.emit('death', { x: target.x, y: target.y, kind: 'unit', role: 'gatherer', team: target.team, id: target.id });
      } else {
        scrap = Math.round((target.stats.cost.metal || 0) * 0.18);
        if (kt && kt.id !== target.team && scrap > 0) { kt.resources.metal += scrap; kt.stats.scrap += scrap; }
        this.emit('death', {
          x: target.x, y: target.y, kind: 'unit', role: 'combat', team: target.team, config: target.config,
          chassis: target.stats.chassis, armor: target.config.armor, scrap, killer: kt ? kt.id : null, id: target.id,
        });
      }
      target.targetId = null;
    } else if (target.kind === 'building') {
      team.stats.buildingsLost++;
      const info = { x: target.x, y: target.y, team: target.team, building: target.type, id: target.id };
      this.emit('buildingDestroyed', info);
      if (target.type === 'hq') this.emit('hqDestroyed', { team: target.team });
      this._removeBuilding(target);
    }
  }

  _updateCombat(u, team, dt) {
    u.cooldown = Math.max(0, u.cooldown - dt);
    u.heat = Math.max(0, u.heat - u.stats.cooling * dt);
    if (u.overheated > 0) u.overheated -= dt;
    const stance = this._stanceFor(u, team);
    let target = u.targetId ? this.entity(u.targetId) : null;
    if (target && !this._targetValid(team, u, target)) { target = null; u.targetId = null; }
    u.retarget -= dt;
    if (u.retarget <= 0) {
      const nt = this._chooseTarget(u, team);
      if (nt) { target = nt; u.targetId = nt.id; }
      else if (!target) { u.targetId = null; }
      u.retarget = 0.42 + this.rng() * 0.24;
    }
    const ownHQ = this.hq(team.id);
    const side = team.id === 'player' ? 1 : -1;
    const enemyHQ = this.hq(team.id === 'player' ? 'enemy' : 'player');

    if (stance === 'retreat') {
      // Fall back to the nearest repair dock, or to the HQ. Defensive fire only.
      let site = ownHQ, bestD = ownHQ ? dist(u.x, u.y, ownHQ.x, ownHQ.y) : Infinity;
      for (const b of team.buildings) {
        if (b.dead || !b.built || b.type !== 'repair') continue;
        const d = dist(u.x, u.y, b.x, b.y);
        if (d < bestD - 2) { bestD = d; site = b; }
      }
      if (site) {
        const stop = site.type === 'hq' ? 5.4 : 4.3;
        if (dist(u.x, u.y, site.x, site.y) > stop + 0.25) this._moveUnitToward(u, site.x, site.y, stop, dt);
        else { u.moving = false; u.path = null; }
      }
      if (target) this._tryFire(u, target, team);
      if (u.hp >= u.maxHp - 0.5 && site && dist(u.x, u.y, site.x, site.y) <= (site.type === 'hq' ? 5.6 : 4.6)) {
        // Repaired: no permanent stance change, but a healthy unit at base may fight if the stance stays retreat; handled by player.
      }
      return;
    }

    // Defend / garrison: hold an anchor, only engage inside a leash.
    if (stance === 'defend' || stance === 'garrison') {
      const anchor = stance === 'garrison'
        ? { x: HQ_POS[team.id].x, y: HQ_POS[team.id].y }
        : { x: HQ_POS[team.id].x + side * 11, y: clamp(30 + (u.laneY - 30) * 0.25, 24, 36) };
      const leash = stance === 'garrison' ? 13 : 19;
      if (target) {
        const aDist = dist(target.x, target.y, anchor.x, anchor.y);
        const td = dist(u.x, u.y, target.x, target.y);
        if ((target.kind === 'unit' && (aDist > leash || td > u.vision * 1.1)) || td > u.vision * 1.45) {
          target = null; u.targetId = null;
        }
      }
      if (!target) {
        if (dist(u.x, u.y, anchor.x, anchor.y) > 3.4) this._moveUnitToward(u, anchor.x, anchor.y, 2.8, dt);
        else { u.moving = false; u.path = null; }
        return;
      }
      const td = dist(u.x, u.y, target.x, target.y);
      const reach = u.stats.range + (target.radius || 0) * 0.45;
      if (td <= reach && td >= u.stats.minRange && losClear(this.grid, u.x, u.y, target.x, target.y)) {
        u.moving = false; u.path = null;
        this._tryFire(u, target, team);
      } else {
        const stop = Math.max(3.0, Math.min(reach * 0.86, 10.5));
        this._moveUnitToward(u, target.x, target.y, stop, dt);
        this._tryFire(u, target, team);
      }
      return;
    }

    // Ranged / skirmish stance.
    if (stance === 'ranged') {
      if (!target) {
        const holdX = 50 + side * 6;
        const goalY = clamp(u.laneY, 18, 42);
        const needMove = side > 0 ? u.x < holdX - 0.8 : u.x > holdX + 0.8;
        if (needMove) this._moveUnitToward(u, holdX, goalY, 1.2, dt);
        else { u.moving = false; u.path = null; }
        return;
      }
      const td = dist(u.x, u.y, target.x, target.y);
      const reach = u.stats.range + (target.radius || 0) * 0.45;
      const ideal = Math.max(4, reach * 0.9);
      const keep = Math.max(3.5, reach * 0.42);
      const hasLos = losClear(this.grid, u.x, u.y, target.x, target.y);
      if (td < keep) {
        // Kite towards own side while keeping the lane.
        const kx = clamp(u.x - side * 4.2, 5, 95);
        const ky = clamp(u.y + (u.y < target.y ? -1 : 1) * 2.2, 6, 54);
        this._moveUnitToward(u, kx, ky, 0.7, dt);
      } else if (td > ideal || !hasLos) {
        this._moveUnitToward(u, target.x, target.y, Math.max(2.8, ideal * 0.88), dt);
      } else {
        u.moving = false; u.path = null;
      }
      this._tryFire(u, target, team);
      return;
    }

    // Advance / hunt: push towards the enemy HQ, stop to engage targets in range.
    if (!target) {
      const goal = enemyHQ ? { x: enemyHQ.x, y: 30 } : { x: side > 0 ? 93 : 7, y: 30 };
      const stop = 6.3;
      if (dist(u.x, u.y, goal.x, goal.y) > stop + 0.5) this._moveUnitToward(u, goal.x, goal.y, stop, dt);
      else { u.moving = false; u.path = null; }
      return;
    }
    const td = dist(u.x, u.y, target.x, target.y);
    const reach = u.stats.range + (target.radius || 0) * 0.45;
    const minR = u.stats.minRange || 0;
    if (td <= reach * 0.97 && td >= minR) {
      if (losClear(this.grid, u.x, u.y, target.x, target.y)) {
        u.moving = false; u.path = null;
        this._tryFire(u, target, team);
      } else {
        // Forest between shooter and target: move around the obstacle.
        this._moveUnitToward(u, target.x, target.y, Math.max(2.8, reach * 0.62), dt);
      }
    } else if (td < minR) {
      // Too close for a braced gun: back off while firing once at range.
      const bx = clamp(u.x - side * 3.5, 5, 95), by = clamp(u.y + (u.laneY - 30) * 0.08, 6, 54);
      this._moveUnitToward(u, bx, by, 0.7, dt);
      this._tryFire(u, target, team);
    } else {
      const stop = Math.max(2.8, Math.min(reach * 0.86, 11.5));
      this._moveUnitToward(u, target.x, target.y, stop, dt);
      this._tryFire(u, target, team);
    }
  }

  _updateUnits(dt) {
    for (const u of this.units) {
      if (u.dead) continue;
      const team = this.teams[u.team];
      u.bob += dt * 6;
      if (u.moving) u.wheel = (u.wheel || 0) + dt * 8;
      if (u.muzzle > 0) u.muzzle = Math.max(0, u.muzzle - dt);
      if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
      if (u.role === 'gatherer') this._updateGatherer(u, team, dt);
      else this._updateCombat(u, team, dt);
    }
  }

  _separateUnits(dt) {
    const arr = this.units;
    for (let i = 0; i < arr.length; i++) {
      const a = arr[i]; if (a.dead) continue;
      for (let j = i + 1; j < arr.length; j++) {
        const b = arr[j]; if (b.dead) continue;
        const minD = (a.radius + b.radius) * 0.95;
        let dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const overlap = (minD - d) * 0.5;
        const ux = dx / d, uy = dy / d;
        const push = Math.min(overlap, 1.2 * dt * 4.0 + 0.02);
        // Buildings and stationary braced units resist pushing more.
        const wa = a.moving ? 1 : 0.35, wb = b.moving ? 1 : 0.35;
        const ax = a.x - ux * push * wa, ay = a.y - uy * push * wa;
        const bx = b.x + ux * push * wb, by = b.y + uy * push * wb;
        if (this._cellFree(Math.floor(ax), Math.floor(ay))) { a.x = ax; a.y = ay; }
        if (this._cellFree(Math.floor(bx), Math.floor(by))) { b.x = bx; b.y = by; }
      }
    }
  }

  // --------------------------------------------------------------- defenses
  _updateDefenses(dt) {
    for (const b of this.buildings) {
      if (b.dead || !b.built) continue;
      if (b.type !== 'turret' && b.type !== 'artillery') continue;
      const team = this.teams[b.team];
      const def = BUILDING_CATALOG[b.type];
      b.cooldown = Math.max(0, b.cooldown - dt);
      b.muzzle = Math.max(0, (b.muzzle || 0) - dt);
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);
      b.retarget -= dt;
      let target = b.targetId ? this.entity(b.targetId) : null;
      if (target && (target.dead || !this.isVisibleTo(team.id, target) || dist(b.x, b.y, target.x, target.y) > def.range + (target.radius || 0) * 0.5 + 1.5)) {
        target = null; b.targetId = null;
      }
      if (!target || b.retarget <= 0) {
        const nt = this._chooseDefenseTarget(b, team, def);
        if (nt) { target = nt; b.targetId = nt.id; }
        else if (!target) b.targetId = null;
        b.retarget = 0.3 + this.rng() * 0.15;
      }
      if (!target) continue;
      const td = dist(b.x, b.y, target.x, target.y);
      const reach = def.range + (target.radius || 0) * 0.5;
      if (td > reach) continue;
      if (def.indirect) {
        if (td < (def.minRange || 0)) continue;
      } else {
        if (td < 0.07 * reach) continue;
        if (!losClear(this.grid, b.x, b.y, target.x, target.y)) continue;
      }
      if (b.cooldown > 0) continue;
      const eff = Math.max(0.45, team.power.eff);
      b.cooldown = def.burst / eff;
      b.muzzle = 0.16;
      b.aimAngle = Math.atan2(target.y - b.y, target.x - b.x);
      this.emit('shot', {
        team: b.team, x: b.x, y: b.y, tx: target.x, ty: target.y,
        projectile: b.type === 'artillery' ? 'artillery' : 'turret', kind: 'building', sourceId: b.id, targetId: target.id,
      });
      this._dealDamage(target, def.dps * def.burst, {
        team: b.team, source: b, projectile: b.type === 'artillery' ? 'artillery' : 'shell', pierce: 0,
      });
    }
  }

  _chooseDefenseTarget(b, team, def) {
    let best = null, bestScore = Infinity;
    for (const e of this.units) {
      if (e.team === team.id || e.dead) continue;
      const d = dist(b.x, b.y, e.x, e.y);
      if (d > def.range + 1.0) continue;
      if (def.indirect) { if (d < (def.minRange || 0)) continue; }
      else if (!losClear(this.grid, b.x, b.y, e.x, e.y)) continue;
      if (!this.canSeePoint(team.id, e.x, e.y)) continue;
      // Prefer closer, armed targets; gatherers only if nothing else is near.
      const score = d + (e.role === 'gatherer' ? 4 : 0);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) return best;
    for (const e of this.buildings) {
      if (e.team === team.id || e.dead) continue;
      const d = dist(b.x, b.y, e.x, e.y) - e.radius * 0.5;
      if (d > def.range) continue;
      if (def.indirect) { if (dist(b.x, b.y, e.x, e.y) < (def.minRange || 0)) continue; }
      else if (!losClear(this.grid, b.x, b.y, e.x, e.y)) continue;
      if (d + 8 < bestScore) { bestScore = d + 8; best = e; }
    }
    return best;
  }

  _updateRepairs(dt) {
    for (const teamId of TEAM_IDS) {
      const team = this.teams[teamId];
      const eff = team.power.eff;
      let healPulse = false;
      for (const b of team.buildings) {
        if (b.dead || !b.built) continue;
        if (b.type === 'repair') {
          b._healTick = (b._healTick || 0) - dt;
          const active = team.power.activeRepairs > 0;
          if (b._repairActive) {
            const rate = BUILDING_CATALOG.repair.healRate * eff;
            for (const u of this.units) {
              if (u.team !== teamId || u.dead || u.hp >= u.maxHp) continue;
              if (dist(u.x, u.y, b.x, b.y) > BUILDING_CATALOG.repair.healRadius) continue;
              u.hp = Math.min(u.maxHp, u.hp + rate * dt);
            }
            if (b._healTick <= 0) { b._healTick = 0.45; healPulse = true; }
          }
          if (b._repairActive) b.working = true; else b.working = false;
        } else if (b.type === 'hq') {
          for (const u of this.units) {
            if (u.team !== teamId || u.dead || u.hp >= u.maxHp) continue;
            if (dist(u.x, u.y, b.x, b.y) <= 5.7) u.hp = Math.min(u.maxHp, u.hp + 9 * dt);
          }
        }
      }
      if (healPulse) {
        for (const b of team.buildings) if (b.type === 'repair' && b.built && b._repairActive) this.emit('healPulse', { x: b.x, y: b.y, team: teamId });
      }
    }
  }

  // --------------------------------------------------------- economy extras
  _updateEconomy(dt) {
    for (const teamId of TEAM_IDS) {
      const team = this.teams[teamId];
      const eff = team.power.eff;
      // Machine shop at the HQ slowly turns metal into components.
      if (team.power.shop) {
        const cost = 4.0 * eff * dt;
        if (team.resources.metal >= cost + 1) {
          team.resources.metal -= cost;
          team.resources.comp += 2.0 * eff * dt;
        }
      }
      team.resources.metal = Math.max(0, team.resources.metal);
      team.resources.comp = Math.max(0, team.resources.comp);
      team.resources.crystal = Math.max(0, team.resources.crystal);
      // A headquarters with no gatherers builds a free emergency gatherer.
      const gatherers = this.units.reduce((n, u) => n + (u.team === teamId && u.role === 'gatherer' && !u.dead ? 1 : 0), 0);
      if (gatherers === 0 && this.hq(teamId)) {
        team.gathererTimer += dt;
        if (team.gathererTimer >= 3.0) {
          team.gathererTimer = 0;
          const r = this.queueGatherer(teamId, { free: true });
          if (r.ok) {
            this.emit('freeGatherer', { team: teamId, x: r.unit.x, y: r.unit.y });
            if (teamId === 'player') this.toast('toast.freeGatherer', {}, 'info');
          }
        }
      } else team.gathererTimer = 0;
    }
  }

  _updateAI(dt) {
    const L = this.level;
    const team = this.teams.enemy;
    this._aiTimer -= dt;
    if (this._aiTimer > 0) return;
    this._aiTimer = clamp(1.15 - L.id * 0.03, 0.62, 1.15);

    const enemyCombat = this.units.reduce((n, u) => n + (u.team === 'enemy' && !u.dead && u.role === 'combat' ? 1 : 0), 0);
    const threatAtBase = this.units.some((u) => u.team === 'player' && !u.dead && u.role === 'combat' && dist(u.x, u.y, 86, 30) < 29);
    if (L.aiMode === 'aggressive') {
      team.stance = 'advance'; team.focus = null;
    } else if (L.aiMode === 'defensive') {
      if (team.stance === 'advance') {
        team.aiPushTimer -= 1;
        if (team.aiPushTimer <= 0) { team.stance = 'defend'; team.focus = null; }
      } else if (threatAtBase || enemyCombat >= 4 + Math.floor(L.id / 2)) {
        team.stance = 'advance';
        team.aiPushTimer = 14 + Math.floor(L.id * 1.6);
      }
    } else {
      team.stance = 'advance'; team.focus = null;
    }

    // Produce the next unit in the level's build order when the queue has room.
    if (team.queue.length < L.queueTarget) {
      const cfg = L.enemyBuilds[team.aiBuildIndex % L.enemyBuilds.length];
      const res = computeStats(cfg, this.catalogOpts('enemy'));
      if (!res.ok) { team.aiBuildIndex++; return; }
      let count = L.batch;
      if (count > 1) {
        const total = res.stats.cost.metal * count;
        // Batch only when we can comfortably afford it.
        if (team.resources.metal < total) count = 1;
      }
      const r = this.queueBatch('enemy', cfg, count, { silent: true });
      if (r.ok) team.aiBuildIndex++;
    }
  }

  setStance(teamId, stance, focus = null) {
    const allowed = ['advance', 'defend', 'ranged', 'retreat', 'hunt'];
    if (!allowed.includes(stance)) return { ok: false, error: 'unknown_stance' };
    const team = this.teams[teamId];
    team.stance = stance;
    team.focus = focus || null;
    return { ok: true, stance, focus: team.focus };
  }

  setCrystalReserve(teamId, value) {
    const team = this.teams[teamId];
    if (!this.crystalsActive) return { ok: false, error: 'no_crystals' };
    team.crystalReserve = clamp(Math.round(Number(value) || 0), 0, 200);
    return { ok: true, reserve: team.crystalReserve };
  }

  // ------------------------------------------------------------------- tick
  tick(dtRaw) {
    if (this.over) return;
    const dt = Math.min(Math.max(dtRaw, 0), 0.06);
    if (dt <= 0) return;
    this.time += dt;

    this._updateAI(dt);
    this._computePower();
    this._updateEconomy(dt);
    this._processProduction(dt);
    this._assignTimer = (this._assignTimer || 0) - dt;
    if (this._assignTimer <= 0) { this._assignTimer = 0.45; this._assignMissingWorkers(); }
    this._updateConstruction(dt);
    this._updateDefenses(dt);
    this._updateRepairs(dt);
    this._updateUnits(dt);
    this._separateUnits(dt);
    this._cleanupDead();
    this._visTimer -= dt;
    if (this._visTimer <= 0) { this._visTimer = 0.32; this.recomputeVisibilityForAll(); }
    this._checkEnd();
  }

  _cleanupDead() {
    if (!this.units.some((u) => u.dead)) return;
    this.units = this.units.filter((u) => {
      if (u.dead) { this.entityMap.delete(u.id); return false; }
      return true;
    });
  }

  _checkEnd() {
    if (this.over) return;
    const phq = this.hq('player'), ehq = this.hq('enemy');
    if (!ehq || ehq.dead) this._finish('player');
    else if (!phq || phq.dead) this._finish('enemy');
  }

  _finish(winner) {
    if (this.over) return;
    this.over = true;
    this.winner = winner;
    this.endedAt = this.time;
    this.emit('gameOver', { winner, time: this.time });
  }

  // -------------------------------------------------------- API for agents
  previewDesign(teamId, config, count = 1) {
    const team = this.teams[teamId];
    const n = Math.max(1, Math.min(12, Math.floor(count) || 1));
    const baseline = team.blueprintStats || computeStats(team.design, this.catalogOpts(teamId)).stats;
    const validated = computeStats(config, this.catalogOpts(teamId));
    const f = Math.max(1, this.factoryCount(teamId));
    const room = UNIT_CAP - this.units.filter((u) => u.team === teamId && !u.dead).length - team.queue.length;
    if (!validated.ok) return { ok: false, error: 'invalid_design', errors: validated.errors };
    const stats = validated.stats;
    const totalCost = zeroCost();
    for (const k of COST_KEYS) totalCost[k] = (stats.cost[k] || 0) * n;
    const affordable = COST_KEYS.every((k) => team.resources[k] + 0.001 >= totalCost[k]);
    const missing = {};
    for (const k of COST_KEYS) if (totalCost[k] - team.resources[k] > 0.001) missing[k] = Math.ceil(totalCost[k] - team.resources[k]);
    return {
      ok: true, config: { ...config }, stats, baseline, count: n, cost: stats.cost, totalCost,
      totalTime: (n * stats.buildTime) / f, unitTime: stats.buildTime, affordable, missing, popRoom: room,
      popOk: room >= n, queueRoom: team.queue.length + n <= 28,
    };
  }

  // Snapshot for agents / UI (compact, visible information only where relevant).
  matchSummary(teamId = 'player') {
    const team = this.teams[teamId];
    const enemy = this.teams[teamId === 'player' ? 'enemy' : 'player'];
    const ownUnits = this.units.filter((u) => u.team === teamId && !u.dead);
    const enemyUnitsAll = this.units.filter((u) => u.team === enemy.id && !u.dead);
    const seenEnemyUnits = enemyUnitsAll.filter((u) => this.canSeePoint(teamId, u.x, u.y));
    const radar = team.buildings.some((b) => b.built && !b.dead && b.type === 'radar');
    const lastContact = seenEnemyUnits.length ? 0 : Math.max(0, Math.round(this.time - (team._lastContactTime || 0)));
    if (seenEnemyUnits.length) team._lastContactTime = this.time;
    return {
      level: this.level.id, terrain: this.level.terrain, time: Math.round(this.time),
      stance: team.stance, focus: team.focus,
      enemyStance: enemy.stance,
      enemyCount: radar ? enemyUnitsAll.length : seenEnemyUnits.length,
      enemyCountExact: radar,
      seenEnemies: seenEnemyUnits.map((u) => ({ role: u.role, chassis: u.role === 'combat' ? u.stats.chassis : 'gatherer' })),
      lastContact,
      enemyProducing: radar ? (enemy.queue[0] ? { ...enemy.queue[0].config } : null) : null,
      ownCombat: ownUnits.filter((u) => u.role === 'combat').length,
      ownGatherers: ownUnits.filter((u) => u.role === 'gatherer').length,
      buildingsAvailable: BUILD_ORDER.filter((t) => isPlayerBuildingAvailable(this.level, team, t)),
      crystalsActive: this.crystalsActive,
      crystalReserve: team.crystalReserve,
      doctrine: this.level.doctrineKey,
    };
  }
}

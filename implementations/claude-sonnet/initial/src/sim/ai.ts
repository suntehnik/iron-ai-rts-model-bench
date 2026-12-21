import type { World, Team, Design, Template, TeamState, ChassisClass } from './types.ts';
import { levelDef, BUILDINGS, DESIGN_SCOUT, DESIGN_TANK } from './data.ts';
import { computeStats, findCompromise, costValue } from './design.ts';
import { orderBuild, queueHarvesters } from './economy.ts';
import { other, teamPower, makeUnit, popUsed, popCap } from './core.ts';
import { nearestPassable } from './nav.ts';

const D = (o: Partial<Design>): Design => ({ ...DESIGN_SCOUT, ...o });

interface Archetype { name: string; design: Design; chassis: ChassisClass }

const ARCH: Record<string, Archetype> = {
  swarm: { name: 'Swarm', chassis: 'light', design: D({}) },
  flamer: { name: 'Flamer', chassis: 'light', design: D({ weapon: 'weapon_flamer', armorFront: 'armor_light', module1: 'module_cooler' }) },
  raider: { name: 'Raider', chassis: 'light', design: D({ drive: 'drive_turbo', power: 'power_reactor', armorFront: 'armor_none' }) },
  brawler: { name: 'Brawler', chassis: 'medium', design: { ...DESIGN_TANK } },
  brawlerAC: { name: 'Gunner', chassis: 'medium', design: { ...DESIGN_TANK, weapon: 'weapon_autocannon', armorFront: 'armor_composite', armorBody: 'armor_composite' } },
  artillery: { name: 'Artillery', chassis: 'medium', design: { ...DESIGN_TANK, weapon: 'weapon_mortar', armorFront: 'armor_light', armorBody: 'armor_none' } },
  heavy: { name: 'Heavy', chassis: 'heavy', design: { ...DESIGN_TANK, chassis: 'chassis_heavy', armorFront: 'armor_heavy', armorBody: 'armor_composite', weapon: 'weapon_cannon' } },
  sniper: { name: 'Sniper', chassis: 'heavy', design: { ...DESIGN_TANK, chassis: 'chassis_heavy', armorFront: 'armor_composite', armorBody: 'armor_light', weapon: 'weapon_longcannon', module1: 'module_radar' } },
};

function setTpl(ts: TeamState, i: number, name: string, d: Design, weight: number): void {
  const checked = findCompromise(d, ts);
  ts.templates[i] = { id: 't' + (i + 1), name, design: checked.design, weight, enabled: weight > 0 };
}

export function aiPickTemplates(w: World, team: Team): void {
  const ts = w.teams[team];
  const has = (c: ChassisClass): boolean => ts.allowedChassis.includes(c);
  const seen = [...w.intel[team].seen.values()].filter(s => w.time - s.t < 60);
  const heavies = seen.filter(s => s.cls === 'heavy').length;
  const lights = seen.filter(s => s.cls === 'light').length;
  const armored = heavies + seen.filter(s => s.cls === 'medium').length;
  const antiArmor = armored > lights && armored >= 2;
  const L = levelDef(w.level);
  let picks: [string, number][] = [];
  if (has('heavy') && has('medium')) {
    picks = antiArmor ? [['sniper', 1], ['heavy', 2], ['brawler', 2]] : lights > 3 ? [['heavy', 2], ['brawlerAC', 2], ['flamer', 1]] : [['heavy', 2], ['brawler', 2], ['swarm', 1]];
    if (L.doctrine === 'aggressive') picks[2] = ['raider', 1];
  } else if (has('medium')) {
    picks = antiArmor ? [['brawler', 3], ['swarm', 1]] : [['brawler', 2], ['swarm', 2], ['flamer', 1]];
  } else {
    picks = lights > 3 ? [['flamer', 2], ['swarm', 2]] : [['swarm', 3], ['flamer', 1]];
  }
  ts.templates = [];
  picks.slice(0, 3).forEach(([k, wt], i) => { const a = ARCH[k]; setTpl(ts, i, a.name, a.design, wt); });
  while (ts.templates.length < 3) ts.templates.push({ id: 't' + (ts.templates.length + 1), name: '—', design: { ...DESIGN_SCOUT }, weight: 0, enabled: false });
}

export function spawnGarrison(w: World, team: Team, n: number): void {
  const hq = w.map.hq[team];
  const mid = w.map.hq[other(team)];
  const a = Math.atan2(mid.y - hq.y, mid.x - hq.x);
  for (let i = 0; i < n; i++) {
    const aa = a + (i - (n - 1) / 2) * 0.55;
    const p = nearestPassable(w, Math.floor(hq.x + Math.cos(aa) * 9), Math.floor(hq.y + Math.sin(aa) * 9), 0, 8);
    if (!p) continue;
    const ts = w.teams[team];
    const d = findCompromise(ts.allowedChassis.includes('heavy') && i % 2 === 0 ? ARCH.heavy.design : ARCH.brawler.design, ts).design;
    const u = makeUnit(w, team, d, 't0', p[0] + 0.5, p[1] + 0.5);
    u.garrison = true;
  }
}

/** The rule-based AI. Used for the enemy, the AI-vs-AI spectator mode, headless balance and as the fallback when LLM calls are unavailable. */
export function aiTick(w: World, team: Team, o: { manageEconomy: boolean; manageTactics: boolean; manageDesign: boolean }): void {
  const ts = w.teams[team];
  const L = levelDef(w.level);
  const mem: any = (w.cache.ai ??= [{}, {}])[team];
  const robots = w.units.filter(u => u.team === team && u.kind === 'robot' && !u.garrison);
  if (o.manageDesign && (w.time - (mem.lastDesign ?? -999) > 30)) { mem.lastDesign = w.time; aiPickTemplates(w, team); }
  if (o.manageEconomy) {
    ts.harvesterTarget = Math.max(ts.harvesterTarget, 5 + (w.level >= 4 ? 1 : 0));
    ts.autoProd = true;
    const pw = teamPower(w, team);
    const building = w.buildings.some(b => b.team === team && !b.built);
    if (!building && pw.demand > pw.supply * 0.85 && ts.metal > 220) orderBuild(w, team, 'power');
    else if (!building && team === 1 && (w.time - (mem.lastBuild ?? 0) > 20) && ts.metal > 520 && !w.spectator) {
      mem.lastBuild = w.time;
      const cnt = (k: string): number => w.buildings.filter(b => b.team === team && b.kind === k).length;
      if (ts.unlockedBuildings.includes('dock') && L.id >= 3 && cnt('dock') < 1) orderBuild(w, team, 'dock', { site: 'base' });
      else if (ts.unlockedBuildings.includes('turret') && cnt('turret') < L.enemyTurrets + 1) orderBuild(w, team, 'turret', { site: 'base' });
    }
    if (team === 1 && L.secondFactory && w.time > 120 && w.buildings.filter(b => b.team === 1 && b.kind === 'factory').length < 2) orderBuild(w, team, 'factory', { site: 'base' });
  }
  if (o.manageTactics && ts.plan.length === 0 || mem.temp) {
    const base = w.map.hq[team];
    // base defence reaction
    const threat = w.units.some(e => e.team !== team && e.kind === 'robot' && Math.hypot(e.x - base.x, e.y - base.y) < 24 && (w.fog ? w.vis[team][Math.floor(e.y) * 100 + Math.floor(e.x)] === 2 : true));
    const hurt = w.buildings.some(b => b.team === team && w.time - b.lastHitT < 6);
    if ((threat || hurt) && !mem.temp && ts.plan.length === 0) {
      mem.temp = true; mem.tempUntil = w.time + 10;
      ts.plan = [{ group: 'all', stance: 'defend', range: 'default', target: 'nearest', retreatHp: 0.2, formation: 'line' }];
    } else if (mem.temp && w.time > mem.tempUntil && !threat) { mem.temp = false; ts.plan = []; }
    else if (mem.temp && threat) mem.tempUntil = w.time + 6;
  }
  if (o.manageTactics && ts.plan.length === 0 && !mem.temp) {
    const mult = L.doctrine === 'defensive' && team === 1 ? 1.6 : L.doctrine === 'aggressive' && team === 1 ? 0.6 : 1;
    ts.waveSize = Math.round((team === 1 ? 4 + Math.min(10, w.level * 1.2) : 6) * mult);
    mem.lastGo ??= w.time;
    if (!ts.waveGo && (robots.length >= ts.waveSize || (w.time - mem.lastGo > 160 && robots.length >= 3))) { ts.waveGo = true; mem.lastGo = w.time; }
    else if (ts.waveGo && robots.length < Math.max(2, ts.waveSize * 0.3)) { ts.waveGo = false; mem.lastGo = w.time; }
    if (team === 1 && L.doctrine === 'aggressive' && robots.filter(r => r.stats.cls === 'light').length >= 4 && w.time > 60) {
      ts.plan = [{ group: 'light', stance: 'raid', range: 'default', target: 'harvesters', retreatHp: 0.25, formation: 'spread' }];
      ts.plan.push({ group: 'medium', stance: 'advance', range: 'default', target: 'nearest', retreatHp: 0.2, formation: 'line' });
      ts.plan.push({ group: 'heavy', stance: 'advance', range: 'default', target: 'nearest', retreatHp: 0.2, formation: 'line' });
      ts.waveGo = true; mem.aggressivePlan = true;
    }
  }
  void costValue; void computeStats; void BUILDINGS; void popUsed; void popCap;
}

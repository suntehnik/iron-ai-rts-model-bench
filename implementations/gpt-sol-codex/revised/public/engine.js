import { calculate, INITIAL_DESIGN, PARTS, TACTICS } from './design.js';
import {
  campaignConfig,
  campaignMap,
  lineVisible,
  route,
  tileAt,
  SWAMP,
} from './map.js';

export const STEP = 0.1;
export const UNIT_CAP = 48;
export const BATCH_SIZE = 3;
export const MAX_QUEUE = 4;
const ASSEMBLY_POWER = 35;
const WORKER_POWER = 8;
const WORKER_SPEED = 7.4;
const PULSE = 5;

export const BUILDINGS = {
  factory: {
    metal: 170,
    parts: 26,
    crystals: 0,
    seconds: 17,
    hp: 620,
    draw: 0,
    min: 1,
  },
  generator: {
    metal: 140,
    parts: 15,
    crystals: 0,
    seconds: 13,
    hp: 470,
    draw: 0,
    power: 80,
    min: 1,
  },
  turret: {
    metal: 120,
    parts: 30,
    crystals: 0,
    seconds: 13,
    hp: 380,
    draw: 20,
    range: 15,
    damage: 35,
    min: 2,
  },
  dock: {
    metal: 140,
    parts: 20,
    crystals: 0,
    seconds: 14,
    hp: 450,
    draw: 60,
    min: 3,
  },
  radar: {
    metal: 160,
    parts: 40,
    crystals: 20,
    seconds: 15,
    hp: 365,
    draw: 40,
    min: 4,
  },
  depot: {
    metal: 180,
    parts: 0,
    crystals: 0,
    seconds: 14,
    hp: 445,
    draw: 10,
    min: 5,
  },
  lab: {
    metal: 250,
    parts: 80,
    crystals: 40,
    seconds: 18,
    hp: 490,
    draw: 50,
    min: 6,
  },
  artillery: {
    metal: 220,
    parts: 60,
    crystals: 30,
    seconds: 17,
    hp: 430,
    draw: 40,
    range: 28,
    damage: 45,
    min: 7,
  },
};

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const stockKeys = ['metal', 'parts', 'crystals'];
const affordable = (resources, cost) =>
  stockKeys.every((key) => resources[key] >= (cost[key] || 0));
const charge = (resources, cost, factor = -1) => {
  for (const key of stockKeys)
    resources[key] += Math.trunc((cost[key] || 0) * factor);
};
const nearest = (from, targets) =>
  targets.reduce(
    (best, target) =>
      !best || distance(from, target) < distance(from, best) ? target : best,
    null,
  );
const aliveOn = (items, team) =>
  items.filter((item) => item.team === team && item.hp > 0);
const isActive = (building) => building.hp > 0 && !building.construction;
const closeTo = (a, b, radius) => distance(a, b) <= radius;
const standardPlan = (id) => ({
  id,
  formation: id === 'flank' ? 'wide' : id === 'guard' ? 'column' : 'line',
  priority: id === 'flank' ? 'workers' : 'nearest',
  retreat: id === 'range' ? 0.19 : 0,
});

export class Game {
  constructor({
    level = 0,
    seed = 123,
    map = campaignMap(level, seed),
    spectator = false,
    ...overrides
  } = {}) {
    const { enemyIncome, enemyHp, doctrine, garrison } = {
      ...campaignConfig(level),
      ...overrides,
    };
    this.level = level;
    this.seed = seed;
    this.map = map;
    this.spectator = spectator;
    this.enemyIncome = spectator ? 1 : enemyIncome;
    this.time = 0;
    this.ticks = 0;
    this.sequence = 0;
    this.result = null;
    this.units = [];
    this.workers = [];
    this.buildings = [];
    this.shots = [];
    this.wrecks = [];
    this.events = [];
    this.intel = [new Map(), new Map()];
    this.economy = [0, 1].map((team) => ({
      metal: team && !spectator ? 235 : 390,
      parts: team && !spectator ? 76 : 128,
      crystals: 0,
      design: { ...INITIAL_DESIGN },
      plan: standardPlan(team && !spectator ? doctrine : 'advance'),
      queue: [],
      reserve: 50,
      mined: 0,
      kills: 0,
      lost: 0,
      lastRecovery: 0,
    }));
    for (const team of [0, 1]) {
      const base = map.bases[team];
      const factor = team === 1 && !spectator ? enemyHp : 1;
      this.addBuilding(team, 'hq', base, 1650 * factor);
      const positions = map.start?.[team] ?? [
        { x: team ? 77 : 24, y: team ? 10 : 42 },
        { x: team ? 96 : 6, y: team ? 34 : 40 },
      ];
      this.addBuilding(team, 'factory', positions[0]);
      this.addBuilding(team, 'generator', positions[1]);
      for (let i = 0; i < 3; i++)
        this.addWorker(team, {
          x: base.x + (team ? -1 : 1) * (1 + i * 2),
          y: base.y + (team ? -1 : 1) * (3 + i * 1.9),
        });
      const presets = [
        { x: 32, y: 17 },
        { x: 37, y: 23 },
        { x: 30, y: 31 },
        { x: 41, y: 32 },
        { x: 37, y: 40 },
        { x: 44, y: 24 },
      ];
      for (const [i, position] of presets.entries()) {
        const at = team ? { x: 103 - position.x, y: position.y + 1 } : position;
        const design =
          i % 3 === 1
            ? {
                ...INITIAL_DESIGN,
                chassis:
                  level && (team || spectator) && level < 2
                    ? 'light'
                    : 'medium',
                armor: 'front',
                weapon: 'cannon',
              }
            : INITIAL_DESIGN;
        this.addUnit(team, design, at, i);
      }
    }
    for (let i = 0; i < (spectator ? 0 : garrison); i++) {
      const hq = this.hq(1);
      const guard = this.addUnit(
        1,
        {
          ...INITIAL_DESIGN,
          chassis: 'medium',
          armor: 'front',
          weapon: 'cannon',
        },
        { x: hq.x - 6, y: hq.y - 6 + i * 6 },
        i,
      );
      guard.garrison = true;
    }
    if (!spectator && level >= 6)
      this.addBuilding(1, 'artillery', { x: 82, y: 29 });
    if (!spectator && level >= 11)
      this.addBuilding(1, 'factory', { x: 89, y: 39 });
    this.updatePower(0);
    this.updatePower(1);
    this.updateIntel();
  }

  hq(team) {
    return this.buildings.find(
      (building) => building.team === team && building.kind === 'hq',
    );
  }
  active(team, kind) {
    return this.buildings.filter(
      (building) =>
        building.team === team && building.kind === kind && isActive(building),
    );
  }
  rules(team) {
    return { level: this.level, lab: this.active(team, 'lab').length > 0 };
  }

  event(type, data = {}) {
    this.events.unshift({ type, at: this.time, ...data });
    if (this.events.length > 30) this.events.length = 30;
  }

  addBuilding(team, kind, point, hp = BUILDINGS[kind]?.hp) {
    const building = {
      id: ++this.sequence,
      team,
      kind,
      x: point.x,
      y: point.y,
      hp,
      maxHp: hp,
      cooldown: 0,
      powered: true,
    };
    this.buildings.push(building);
    return building;
  }

  addWorker(team, point) {
    const worker = {
      id: ++this.sequence,
      team,
      kind: 'worker',
      x: point.x,
      y: point.y,
      hp: 76,
      maxHp: 76,
      load: 0,
      cargo: 'metal',
      gather: 0,
      danger: 0,
      targetDeposit: null,
    };
    this.workers.push(worker);
    return worker;
  }

  addUnit(team, design, point, lane = this.sequence % 7) {
    const stats = calculate(design, this.rules(team));
    const unit = {
      id: ++this.sequence,
      team,
      kind: 'unit',
      x: point.x,
      y: point.y,
      hp: stats.hp,
      maxHp: stats.hp,
      design: { ...design },
      stats,
      lane,
      cooldown: (this.sequence % 7) * 0.09,
      heat: 0,
      heading: team ? -1 : 1,
    };
    this.units.push(unit);
    return unit;
  }

  updatePower(team) {
    const factories = this.active(team, 'factory');
    const workers = aliveOn(this.workers, team);
    const economy = this.economy[team];
    economy.capacity =
      (this.hq(team).hp > 0 ? 20 : 0) +
      this.active(team, 'generator').reduce(
        (total, generator) => total + BUILDINGS[generator.kind].power,
        0,
      );
    let used = 0;
    for (const worker of workers) {
      worker.powered = used + WORKER_POWER <= economy.capacity;
      if (worker.powered) used += WORKER_POWER;
    }
    for (const building of this.buildings.filter(
      (item) =>
        item.team === team && isActive(item) && BUILDINGS[item.kind]?.draw,
    )) {
      let draw = BUILDINGS[building.kind].draw;
      if (
        building.kind === 'dock' &&
        !this.units.some(
          (unit) =>
            unit.team === team &&
            unit.hp > 0 &&
            unit.hp < unit.maxHp &&
            closeTo(unit, building, 5),
        )
      )
        draw = 0;
      building.powered = used + draw <= economy.capacity;
      if (building.powered) used += draw;
    }
    for (const [index, factory] of factories.entries()) {
      factory.powered = used + ASSEMBLY_POWER <= economy.capacity;
      if (factory.powered && economy.queue[index]) used += ASSEMBLY_POWER;
    }
    economy.draw = used;
  }

  validate(action, team = 0) {
    if (this.result) return 'finished';
    if (!action || typeof action !== 'object' || Array.isArray(action))
      return 'badAction';
    const allowed = {
      design: ['type', 'parts', 'budget'],
      tactic: ['type', 'plan', 'formation', 'priority', 'retreat'],
      produce: ['type', 'count'],
      worker: ['type'],
      build: ['type', 'building', 'site', 'workers'],
      cancelBuild: ['type', 'id'],
      reserve: ['type', 'amount'],
      cancelBatch: ['type', 'id'],
    };
    if (
      typeof action.type !== 'string' ||
      !Object.hasOwn(allowed, action.type) ||
      Object.keys(action).some((key) => !allowed[action.type].includes(key))
    )
      return 'badAction';
    const economy = this.economy[team];
    switch (action.type) {
      case 'design': {
        if (
          !action.parts ||
          typeof action.parts !== 'object' ||
          Array.isArray(action.parts) ||
          !Object.keys(action.parts).length
        )
          return 'badAction';
        for (const [category, part] of Object.entries(action.parts)) {
          if (
            !Object.hasOwn(PARTS, category) ||
            typeof part !== 'string' ||
            !Object.hasOwn(PARTS[category], part)
          )
            return 'unknownPart';
        }
        const stats = calculate(
          { ...economy.design, ...action.parts },
          this.rules(team),
        );
        if (stats.issues.length) return stats.issues[0];
        if (action.budget !== undefined) {
          if (
            typeof action.budget !== 'number' ||
            !Number.isFinite(action.budget) ||
            action.budget < 0 ||
            action.budget > 4
          )
            return 'badAction';
          const previous = calculate(economy.design, this.rules(team));
          if (
            stats.metal + stats.parts + stats.crystals >
            (previous.metal + previous.parts + previous.crystals) *
              (1 + action.budget)
          )
            return 'budget';
        }
        return null;
      }
      case 'tactic':
        return TACTICS.includes(action.plan) &&
          (action.formation === undefined ||
            ['line', 'wide', 'column'].includes(action.formation)) &&
          (action.priority === undefined ||
            ['nearest', 'armor', 'workers', 'buildings'].includes(
              action.priority,
            )) &&
          (action.retreat === undefined ||
            (typeof action.retreat === 'number' &&
              action.retreat >= 0 &&
              action.retreat <= 0.75))
          ? null
          : 'badAction';
      case 'produce': {
        if (
          !Number.isInteger(action.count) ||
          action.count < 1 ||
          action.count > 6
        )
          return 'badAction';
        const stats = calculate(economy.design, this.rules(team));
        if (stats.issues.length) return stats.issues[0];
        if (!this.active(team, 'factory').length) return 'noFactory';
        if (economy.queue.length >= MAX_QUEUE) return 'queueFull';
        if (
          aliveOn(this.units, team).length +
            economy.queue.reduce((sum, batch) => sum + batch.remaining, 0) +
            action.count >
          UNIT_CAP
        )
          return 'unitCap';
        return affordable(economy, this.batchCost(team, action.count))
          ? null
          : 'funds';
      }
      case 'worker':
        if (aliveOn(this.workers, team).length >= 7) return 'workerCap';
        return economy.metal >= 65 ? null : 'funds';
      case 'cancelBatch':
        return economy.queue.some((batch) => batch.id === action.id)
          ? null
          : 'badAction';
      case 'reserve':
        return this.level >= 4 &&
          Number.isInteger(action.amount) &&
          action.amount >= 0 &&
          action.amount <= 400
          ? null
          : 'badAction';
      case 'build': {
        const data =
          Object.hasOwn(BUILDINGS, action.building) &&
          BUILDINGS[action.building];
        if (
          !data ||
          this.level < data.min ||
          (action.workers !== undefined && ![1, 2].includes(action.workers))
        )
          return 'technology';
        if (
          action.site !== undefined &&
          !['base', 'front', 'north', 'south'].includes(action.site)
        )
          return 'badAction';
        if (
          this.buildings.filter(
            (building) =>
              building.team === team &&
              building.hp > 0 &&
              building.construction,
          ).length >= 2
        )
          return 'constructionCap';
        if (!this.siteFor(team, action.site || 'base')) return 'noSite';
        return affordable(economy, data) ? null : 'funds';
      }
      case 'cancelBuild':
        return this.buildings.some(
          (building) =>
            building.id === action.id &&
            building.team === team &&
            building.hp > 0 &&
            building.construction,
        )
          ? null
          : 'badAction';
    }
    return 'badAction';
  }

  batchCost(team, count, design = this.economy[team].design) {
    const stats = calculate(design, this.rules(team));
    return Object.fromEntries(
      stockKeys.map((key) => [key, stats[key] * count]),
    );
  }

  siteFor(team, zone) {
    return this.map.sites[team].find(
      (site) =>
        (zone === 'base'
          ? !site.front
          : zone === 'front'
            ? site.front
            : site.zone === zone) &&
        !this.buildings.some(
          (building) => building.hp > 0 && closeTo(building, site, 3.9),
        ),
    );
  }

  execute(action, team = 0) {
    const issue = this.validate(action, team);
    if (issue) return { ok: false, issue };
    const economy = this.economy[team];
    switch (action.type) {
      case 'design':
        economy.design = { ...economy.design, ...action.parts };
        this.event('design', { team });
        break;
      case 'tactic': {
        const { type, plan, ...settings } = action;
        economy.plan = { ...standardPlan(plan), ...settings };
        for (const unit of aliveOn(this.units, team)) unit.withdrawing = false;
        this.event('tactic', { team, plan });
        break;
      }
      case 'produce': {
        const stats = calculate(economy.design, this.rules(team));
        charge(economy, this.batchCost(team, action.count));
        economy.queue.push({
          id: ++this.sequence,
          design: { ...economy.design },
          stats,
          count: action.count,
          remaining: action.count,
          elapsed: 0,
        });
        this.event('queued', { team, count: action.count });
        break;
      }
      case 'cancelBatch': {
        const index = economy.queue.findIndex(
          (batch) => batch.id === action.id,
        );
        const [batch] = economy.queue.splice(index, 1);
        charge(
          economy,
          Object.fromEntries(
            stockKeys.map((key) => [key, batch.stats[key] * batch.remaining]),
          ),
          0.75,
        );
        break;
      }
      case 'worker':
        economy.metal -= 65;
        this.addWorker(team, { x: this.hq(team).x, y: this.hq(team).y + 3 });
        break;
      case 'reserve':
        economy.reserve = action.amount;
        break;
      case 'build': {
        const data = BUILDINGS[action.building];
        const building = this.addBuilding(
          team,
          action.building,
          this.siteFor(team, action.site || 'base'),
        );
        building.hp = data.hp * 0.32;
        building.construction = {
          progress: 0,
          workers: action.workers || 1,
          cost: data,
        };
        this.event('construction', { team, building: action.building });
        break;
      }
      case 'cancelBuild': {
        const building = this.buildings.find((item) => item.id === action.id);
        charge(economy, building.construction.cost, 0.75);
        building.hp = 0;
        delete building.construction;
        break;
      }
    }
    return { ok: true };
  }

  move(entity, point, speed) {
    if (
      !entity.path ||
      !entity.goal ||
      distance(entity.goal, point) > 2 ||
      this.time - entity.pathAt > 4
    ) {
      entity.goal = { x: point.x, y: point.y };
      entity.path = route(
        this.map,
        entity,
        point,
        entity.design?.chassis === 'heavy',
      );
      entity.pathAt = this.time;
    }
    while (entity.path.length > 1 && closeTo(entity, entity.path[0], 0.32))
      entity.path.shift();
    const target = entity.path[0];
    if (!target) return;
    const length = distance(entity, target);
    if (length < 0.05) return;
    const mud =
      tileAt(this.map, entity.x, entity.y) === SWAMP
        ? entity.design?.chassis === 'heavy'
          ? 0.4
          : 0.5
        : 1;
    const fraction = Math.min(1, (speed * STEP * mud) / length);
    entity.heading = target.x >= entity.x ? 1 : -1;
    entity.x += (target.x - entity.x) * fraction;
    entity.y += (target.y - entity.y) * fraction;
  }

  step() {
    if (this.result) return;
    this.time = ++this.ticks * STEP;
    if (this.ticks % PULSE === 1) {
      this.updatePower(0);
      this.updatePower(1);
      this.updateIntel();
    }
    if (this.ticks % 10 === 1) {
      this.ai(1);
      if (this.spectator) this.ai(0);
    }
    for (const team of [0, 1]) this.produce(team);
    this.construction();
    for (const worker of this.workers) if (worker.hp > 0) this.work(worker);
    for (const unit of this.units) if (unit.hp > 0) this.fight(unit);
    this.buildingCombat();
    for (const team of [0, 1]) {
      const hq = this.hq(team);
      if (hq.hp <= 0) {
        this.result = team === 1 ? 'victory' : 'defeat';
        this.event(this.result);
        break;
      }
      const economy = this.economy[team];
      if (aliveOn(this.workers, team).length) economy.lastRecovery = this.time;
      else if (this.time - economy.lastRecovery >= 12) {
        this.addWorker(team, { x: hq.x, y: hq.y + 2 });
        economy.lastRecovery = this.time;
        this.event('recovery', { team });
      }
    }
    this.units = this.units.filter((unit) => unit.hp > 0);
    this.workers = this.workers.filter((worker) => worker.hp > 0);
    this.shots = this.shots.filter((shot) => this.time - shot.at <= 0.55);
    this.wrecks = this.wrecks.filter(
      (wreck) => wreck.amount > 0 && this.time - wreck.at < 95,
    );
  }

  produce(team) {
    const economy = this.economy[team];
    const factories = this.active(team, 'factory');
    const finished = [];
    for (const [index, batch] of economy.queue.entries()) {
      const factory = factories[index];
      if (!factory?.powered) break;
      batch.elapsed += STEP;
      if (batch.elapsed < batch.stats.seconds) continue;
      batch.elapsed = 0;
      batch.remaining--;
      const point = {
        x: factory.x + (team ? -1 : 1) * 4,
        y: factory.y + (team ? 2 : 1) + batch.remaining,
      };
      this.addUnit(team, batch.design, point);
      this.event('deployed', { team });
      if (!batch.remaining) finished.push(batch.id);
    }
    if (finished.length)
      economy.queue = economy.queue.filter(
        (batch) => !finished.includes(batch.id),
      );
  }

  ai(team) {
    const economy = this.economy[team];
    const integer = Math.floor(this.time);
    if (integer > 0 && integer % 18 === 7 && economy.queue.length < 2) {
      const advanced = integer > 30;
      const chassis =
        this.level >= 4 && advanced && economy.crystals >= 20
          ? 'heavy'
          : this.level === 0 || this.level >= 2
            ? 'medium'
            : 'light';
      const design = {
        type: 'design',
        parts: {
          chassis,
          armor: advanced ? 'front' : 'light',
          weapon: integer % 3 === 1 || advanced ? 'cannon' : 'pulse',
          drive: 'standard',
        },
      };
      this.execute(design, team);
      const order = this.execute(
        { type: 'produce', count: this.level >= 5 ? 3 : 2 },
        team,
      );
      if (!order.ok) this.execute({ type: 'produce', count: 1 }, team);
    }
    if (
      this.level >= 5 &&
      integer === 60 &&
      economy.plan.id === 'hold' &&
      this.intel[team].size &&
      !this.spectator
    )
      this.execute({ type: 'tactic', plan: 'advance' }, team);
    if (this.level >= 2 && integer === 45)
      this.execute({ type: 'build', building: 'turret' }, team);
    if (this.level >= 3 && integer === 110)
      this.execute({ type: 'build', building: 'dock' }, team);
  }

  construction() {
    for (const worker of this.workers)
      if (
        worker.building &&
        (!worker.building.construction ||
          worker.building.hp <= 0 ||
          worker.danger > this.time)
      )
        worker.building = null;
    for (const building of this.buildings.filter(
      (item) => item.hp > 0 && item.construction,
    )) {
      const data = building.construction;
      const assigned = this.workers.filter(
        (worker) => worker.building === building && worker.hp > 0,
      );
      const candidates = aliveOn(this.workers, building.team)
        .filter((worker) => !worker.building && worker.danger <= this.time)
        .sort(
          (a, b) =>
            a.load - b.load || distance(a, building) - distance(b, building),
        );
      assigned.push(...candidates.slice(0, data.workers - assigned.length));
      let working = 0;
      for (const worker of assigned) {
        worker.building = building;
        if (closeTo(worker, building, 2.25)) working++;
        else this.move(worker, building, WORKER_SPEED);
      }
      if (!working) continue;
      data.progress += STEP * (working === 2 ? 1.6 : 1);
      building.hp = Math.min(
        building.maxHp,
        building.hp +
          ((building.maxHp * 0.68) / data.cost.seconds) *
            STEP *
            (working === 2 ? 1.6 : 1),
      );
      if (data.progress >= data.cost.seconds) {
        delete building.construction;
        this.event('built', { team: building.team, building: building.kind });
      }
    }
  }

  work(worker) {
    if (worker.building) return;
    const { team } = worker;
    const economy = this.economy[team];
    const hq = this.hq(team);
    const depot = nearest(worker, [
      hq,
      ...this.active(team, 'depot').filter((site) => site.powered),
    ]);
    if (worker.danger > this.time) {
      this.move(worker, hq, WORKER_SPEED);
      return;
    }
    if (worker.load) {
      if (!closeTo(worker, depot, 2.7)) this.move(worker, depot, WORKER_SPEED);
      else {
        const amount = Math.ceil(worker.load * (team ? this.enemyIncome : 1));
        economy[worker.cargo] += amount;
        if (worker.cargo === 'metal') {
          const refined = Math.ceil(amount * 0.21);
          economy.mined += amount;
          economy.metal -= refined;
          economy.parts += refined;
        }
        worker.load = 0;
        worker.targetDeposit = null;
      }
      return;
    }
    if (!worker.powered) return;
    if (!worker.targetDeposit || worker.targetDeposit.amount === 0) {
      const active = aliveOn(this.workers, team);
      const crystalWorker =
        this.level >= 4 &&
        economy.crystals < economy.reserve &&
        active.indexOf(worker) === active.length - 1;
      const safe = this.map.deposits.find((deposit) => deposit.safe === team);
      const claimed = this.map.deposits.filter(
        (deposit) =>
          deposit.safe === undefined &&
          deposit.kind === 'metal' &&
          this.units.some(
            (unit) => unit.team === team && closeTo(unit, deposit, 12),
          ) &&
          !this.units.some(
            (unit) =>
              unit.team !== team &&
              closeTo(unit, deposit, 8) &&
              this.detected(team, unit),
          ),
      );
      const salvage = this.wrecks.filter(
        (wreck) =>
          wreck.amount > 0 &&
          closeTo(wreck, worker, 10) &&
          this.units.some(
            (unit) => unit.team === team && closeTo(unit, wreck, 12),
          ),
      );
      worker.targetDeposit = crystalWorker
        ? nearest(
            worker,
            this.map.deposits.filter((deposit) => deposit.kind === 'crystals'),
          )
        : nearest(depot, [
            ...(worker.id % 3 === 0 ? claimed : []),
            ...salvage,
          ]) || safe;
      worker.gather = 0;
    }
    const deposit = worker.targetDeposit;
    if (!deposit) return;
    if (!closeTo(worker, deposit, 2.2)) {
      this.move(
        worker,
        { x: deposit.x + ((worker.id % 3) - 1) * 1.15, y: deposit.y },
        WORKER_SPEED,
      );
      return;
    }
    worker.gather += STEP;
    if (worker.gather < (deposit.kind === 'crystals' ? 5 : 2.5)) return;
    worker.load = deposit.amount ?? (deposit.kind === 'crystals' ? 25 : 55);
    worker.cargo = deposit.kind;
    if (deposit.amount !== undefined) deposit.amount = 0;
  }

  detected(team, target) {
    if (!this.map.fog) return true;
    const sources = this.visionSources?.[team] ?? this.observers(team);
    return sources.some(
      (observer) =>
        closeTo(observer, target, observer.vision) &&
        lineVisible(this.map, observer, target),
    );
  }

  observers(team) {
    const buildings = aliveOn(this.buildings, team)
      .filter(isActive)
      .map((building) => ({
        x: building.x,
        y: building.y,
        vision:
          building.kind === 'hq'
            ? 24
            : building.kind === 'radar' && building.powered
              ? 40
              : 18,
      }));
    const units = aliveOn(this.units, team).map((unit) => ({
      x: unit.x,
      y: unit.y,
      vision:
        { light: 24, medium: 20, heavy: 18 }[unit.design.chassis] *
        unit.stats.visionFactor,
    }));
    return [
      ...buildings,
      ...units,
      ...aliveOn(this.workers, team).map((worker) => ({
        x: worker.x,
        y: worker.y,
        vision: 16,
      })),
    ];
  }

  updateIntel() {
    if (!this.map.fog) return;
    this.visionSources = [this.observers(0), this.observers(1)];
    for (const team of [0, 1]) {
      for (const entity of [
        ...this.units,
        ...this.workers,
        ...this.buildings,
      ]) {
        if (
          entity.hp <= 0 ||
          entity.team === team ||
          !this.detected(team, entity)
        )
          continue;
        this.intel[team].set(entity.id, {
          kind: entity.kind,
          chassis: entity.design?.chassis,
          weapon: entity.design?.weapon,
          at: this.time,
        });
      }
    }
  }

  fire(source, target, damage, arc = false) {
    source.heading = target.x >= source.x ? 1 : -1;
    target.hp -= damage;
    this.shots.push({
      at: this.time,
      from: { x: source.x, y: source.y, kind: source.kind },
      to: { x: target.x, y: target.y, kind: target.kind },
      team: source.team,
      arc,
      destroyed: target.hp <= 0,
    });
    if (target.kind === 'worker') target.danger = this.time + 5;
    if (target.hp <= 0 && ['unit', 'worker'].includes(target.kind)) {
      this.economy[source.team].kills++;
      this.economy[target.team].lost++;
      this.wrecks.push({
        x: target.x,
        y: target.y,
        kind: 'metal',
        at: this.time,
        amount: 14,
      });
    }
  }

  fight(unit) {
    const { team, stats } = unit;
    const plan = this.economy[team].plan;
    const home = this.hq(team);
    const enemy = this.hq(1 - team);
    unit.cooldown -= STEP;
    unit.heat = Math.max(0, unit.heat - stats.cooling * STEP);
    if (unit.hp / unit.maxHp <= plan.retreat && !unit.garrison)
      unit.withdrawing = true;
    if (unit.hp >= unit.maxHp * 0.82) unit.withdrawing = false;
    if ((plan.id === 'retreat' || unit.withdrawing) && !unit.garrison) {
      const repair = nearest(unit, [
        home,
        ...this.active(team, 'dock').filter((dock) => dock.powered),
      ]);
      if (!closeTo(unit, repair, 4)) this.move(unit, repair, stats.speed);
      return;
    }
    const foes = [
      ...aliveOn(this.units, 1 - team),
      ...aliveOn(this.workers, 1 - team),
      ...aliveOn(this.buildings, 1 - team),
    ];
    const direct = foes.filter(
      (target) =>
        closeTo(unit, target, stats.range + (target.kind === 'hq' ? 3 : 0)) &&
        lineVisible(this.map, unit, target) &&
        this.detected(team, target),
    );
    const priority = {
      armor: (target) =>
        target.design?.armor !== 'light' && target.kind === 'unit',
      workers: (target) => target.kind === 'worker',
      buildings: (target) => target.maxHp > 350,
    };
    const targeted = priority[plan.priority]
      ? direct.filter(priority[plan.priority])
      : [];
    const machines = direct.filter((target) => target.kind === 'unit');
    const target = nearest(
      unit,
      targeted.length ? targeted : machines.length ? machines : direct,
    );
    if (target) {
      if (
        unit.cooldown <= 0 &&
        unit.heat + stats.heat <= Math.max(stats.cooling * 2.3, stats.heat)
      ) {
        unit.cooldown = stats.cooldown;
        unit.heat += stats.heat;
        this.fire(unit, target, stats.damage);
      }
      if (plan.id === 'range' && closeTo(unit, target, stats.range * 0.55)) {
        const point = { x: unit.x + (team ? 5 : -5), y: unit.y };
        if (point.x > 2 && point.x < 98)
          this.move(unit, point, stats.speed * 0.63);
      }
      return;
    }
    let goal = enemy;
    if (unit.garrison || plan.id === 'hold') {
      goal = {
        x: home.x + (team ? -1 : 1) * (unit.garrison ? 8 : 19),
        y: home.y + ((unit.lane % 7) - 3) * 4,
      };
    } else if (plan.id === 'guard') {
      const guarded = nearest(unit, aliveOn(this.workers, team));
      if (guarded) goal = guarded;
    } else {
      const spread =
        plan.formation === 'wide' ? 5 : plan.formation === 'column' ? 1.5 : 3.3;
      const sighted = foes.filter(
        (foe) =>
          foe.kind === 'unit' &&
          closeTo(unit, foe, 22) &&
          this.detected(team, foe),
      );
      const seek = nearest(unit, sighted);
      const flanking = plan.id === 'flank' && !closeTo(unit, enemy, 32);
      if (flanking && (team ? unit.x > 30 : unit.x < 70))
        goal = { x: team ? 24 : 76, y: unit.lane % 2 ? 50 : 10 };
      else if (seek) goal = seek;
      else if (!closeTo(unit, enemy, 25))
        goal = {
          x: enemy.x,
          y: Math.min(
            57,
            Math.max(3, unit.y + ((unit.lane % 7) - 3) * spread * 0.12),
          ),
        };
    }
    if (!closeTo(unit, goal, 2.8)) this.move(unit, goal, stats.speed);
  }

  buildingCombat() {
    for (const team of [0, 1]) {
      const hq = this.hq(team);
      const allies = aliveOn(this.units, team);
      for (const unit of allies)
        if (closeTo(hq, unit, 6))
          unit.hp = Math.min(unit.maxHp, unit.hp + STEP * 10);
      for (const dock of this.active(team, 'dock').filter(
        (building) => building.powered,
      )) {
        const damaged = nearest(
          dock,
          allies.filter(
            (unit) => unit.hp < unit.maxHp && closeTo(unit, dock, 5),
          ),
        );
        if (damaged)
          damaged.hp = Math.min(damaged.maxHp, damaged.hp + STEP * 25);
      }
      for (const turret of [
        ...this.active(team, 'turret'),
        ...this.active(team, 'artillery'),
      ]) {
        if (!turret.powered || (turret.cooldown -= STEP) > 0) continue;
        const artillery = turret.kind === 'artillery';
        const data = BUILDINGS[turret.kind];
        const target = nearest(
          turret,
          [
            ...aliveOn(this.units, 1 - team),
            ...aliveOn(this.workers, 1 - team),
          ].filter(
            (unit) =>
              closeTo(turret, unit, data.range) &&
              this.detected(team, unit) &&
              (artillery || lineVisible(this.map, turret, unit)),
          ),
        );
        if (target) {
          turret.cooldown = artillery ? 2 : 1;
          this.fire(turret, target, data.damage, artillery);
        }
      }
    }
  }
}

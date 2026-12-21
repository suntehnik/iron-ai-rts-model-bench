import { Terrain, cell } from './terrain.js';
import { stats, initial, parts, validate, project, costs, unlock, kinds } from './design.js';
export const dt = 0.05;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (n, a, b) => Math.max(a, Math.min(n, b));
export const closest = (list, u) => list.reduce((a, b) => (!a || dist(b, u) < dist(a, u) ? b : a), null);
const pos = (x, y) => ({ x, y });
export class Match {
  constructor(level = 0, spectate = false, seed) {
    this.level = level;
    this.spectate = spectate;
    this.tick = 0;
    this.next = 0;
    this.units = [];
    this.fx = [];
    this.winner = null;
    this.mines = [pos(19, 54), pos(33, 55), pos(84, 39), pos(94, 35), pos(49, 9), pos(54, 52)];
    if (level >= 4) this.mines.push({ ...pos(48, 26), gem: true }, { ...pos(52, 35), gem: true });
    this.sides = [0, 1].map((id) => {
      const b = {
        id,
        metal: 480,
        comp: 164,
        gems: 0,
        reserve: 60,
        design: { ...initial },
        plan: 0,
        target: 0,
        shape: 0,
        retreat: 0,
        queue: [],
        repeat: false,
        kills: 0,
        income: 0,
        army: [],
        workers: [],
        sites: [],
        serial: 0,
      };
      b.hq = this.add(id, 'hq', id ? 89 : 12, id ? 17 : 22, 1050);
      b.factory = this.add(id, 'factory', id ? 70 : 25, id ? 10 : 43, 550);
      b.power = this.add(id, 'power', id ? 96 : 4, id ? 29 : 36, 390);
      return b;
    });
    this.map = new Terrain(level, [...this.units, ...this.mines], seed);
    for (let b of this.sides) {
      b.pads = [
        [23, 23],
        [16, 35],
        [30, 12],
        [9, 9],
        [7, 50],
        [29, 34],
        [20, 10],
        [34, 47],
        [41, 29],
        [46, 12],
        [45, 48],
        [38, 38],
      ].map(([x, y], j) => {
        const n = this.map.nearest(cell(b.id ? 99 - x : x, b.id ? 59 - y : y), 2);
        return { x: n % 100, y: Math.floor(n / 100), zone: j < 8 ? 0 : j === 9 ? 2 : j === 10 ? 3 : 1 };
      });
    }
    for (let b of this.sides) {
      const i = b.id;
      const rank = i && !spectate ? level : 0;
      b.rank = rank;
      b.mult = [1, 0.7, 0.85, 0.95, 1, 1.1, 1.05, 1.15][rank] ?? 1.15 + (rank - 7) * 0.05;
      b.doctrine =
        rank === 5 || rank === 6 ? 'Оборонять ворота' : rank >= 7 ? 'Штурм штаба' : 'Контроль центра';
      if (rank === 1) b.design.chassis = 0;
      if (rank >= 6) b.hq.hp = b.hq.max = Math.round(1050 * 1.25);
      if (rank >= 6) this.add(i, 'artillery', 83, 23, 440);
      if (rank >= 11) this.add(i, 'factory', 85, 7, 550);
      for (let j = 0; j < 4; j++) {
        let u = this.worker(b);
        u.x = i ? 82 + j * 4 : 15 + j * 6;
        u.y = i ? 24 + j * 3 : 51 - (j % 2) * 4;
        u.load = j % 2 ? 34 : 0;
      }
      for (let j = 0; j < 10; j++) {
        const d = {
          ...initial,
          chassis: j === 4 ? 2 : j % 3 === 1 ? 1 : 0,
          gun: j === 1 || j === 4 || j === 5 ? 1 : 0,
        };
        if (rank > 0 && rank < 4) d.chassis = Math.min(d.chassis, rank === 1 ? 0 : 1);
        let x = i ? 62 + (j % 3) * 5 : 50 - (j % 3) * 6,
          y = 12 + j * 4.05;
        if (level === 3 && i && !spectate) x += 2;
        if (!level) {
          x = (i ? [60, 73, 65, 58, 71, 64, 59, 76, 68, 61] : [31, 39, 47, 54, 44, 33, 51, 39, 47, 55])[j];
          y = (i ? [10, 17, 21, 28, 30, 37, 35, 43, 47, 50] : [9, 15, 17, 24, 27, 26, 34, 37, 44, 48])[j];
          if (j === 8) d.gun = 1;
        }
        const bot = this.spawn(b, d, x, y);
        bot.cool = ((bot.id * 7) % 11) * 0.047;
      }
      for (let j = 0; j < (rank < 5 ? 0 : rank < 7 ? 2 : Math.min(14, rank - 4)); j++) {
        this.spawn(b, { ...initial, armor: 1, gun: j % 2 }, b.hq.x - 6, b.hq.y + 4 * (j % 4)).guard = true;
      }
      this.refresh(b);
      this.execute(i, { type: 'design', count: 3 });
    }
    for (const b of this.sides) this.observe(b);
  }
  add(side, kind, x, y, hp) {
    const u = {
      id: ++this.next,
      side,
      kind,
      x,
      y,
      hp,
      max: hp,
      cool: 0,
      heat: 0,
      last: -500,
      face: side ? -1 : 1,
    };
    this.units.push(u);
    return u;
  }
  worker(b) {
    const w = this.add(b.id, 'worker', b.hq.x + 1, b.hq.y + 6, 65);
    w.load = 0;
    w.slot = b.serial++;
    return w;
  }
  spawn(b, d, x = b.factory.x, y = b.factory.y) {
    let s = stats(d, this.level),
      u = this.add(b.id, 'bot', x, y, s.hp);
    Object.assign(u, { d: { ...d }, s, lane: (((b.serial++ * 3) % 9) - 4) * 3.2, version: b.version || 1 });
    this.event('spawn', u);
    return u;
  }
  refresh(b) {
    const all = this.units.filter((u) => u.side === b.id && u.hp > 0);
    b.army = all.filter((u) => u.kind === 'bot');
    b.workers = all.filter((u) => u.kind === 'worker');
    b.sites = all.filter((u) => !u.s && !['worker', 'hq'].includes(u.kind));
    b.factories = b.sites.filter((u) => u.kind === 'factory' && !u.build);
    b.builds = b.sites.filter((u) => u.build);
    b.online = b.sites.filter((u) => !u.build);
    b.lab = b.online.some((u) => u.kind === 'lab');
    b.docks = b.online.filter((u) => u.kind === 'dock');
    b.capacity = 45 + 120 * b.sites.filter((u) => u.kind === 'power' && !u.build).length;
    b.used = b.workers.length * 8 + 12 + Math.min(b.queue.length, b.factories.length) * 80;
    for (let u of b.online)
      if (!['power', 'factory'].includes(u.kind) && (u.kind !== 'dock' || u.active))
        b.used += costs[kinds.indexOf(u.kind)][4];
    b.factor = Math.min(1, b.capacity / b.used);
  }
  sight(u) {
    return u.build
      ? 0
      : (u.s?.sight ?? (u.kind === 'hq' ? 24 : u.kind === 'radar' ? 40 : u.kind === 'worker' ? 20 : 18));
  }
  visible(b, t) {
    return !this.level || b.eyes.some((a) => dist(a, t) <= this.sight(a) && this.map.clear(a, t));
  }
  observe(b) {
    const e = this.sides[1 - b.id];
    b.eyes = [b.hq, ...b.army, ...b.workers, ...b.sites].filter((u) => u.hp > 0 && !u.build);
    b.seen = new Set();
    let seen = 0;
    for (let t of [e.hq, ...e.army, ...e.workers, ...e.sites]) {
      if (!this.visible(b, t)) continue;
      b.seen.add(t.id);
      if (t.s) {
        seen++;
        b.lastModel = { ...t.d };
        b.contact = Math.floor(this.time);
      }
    }
    const radar = b.sites.some((t) => t.kind === 'radar' && !t.build);
    b.intel = {
      seen,
      contact: b.contact,
      lastModel: b.lastModel,
      ...(radar ? { army: e.army.length, production: e.queue[0]?.d } : {}),
    };
  }
  shown(u) {
    return (
      !this.level || this.spectate || !u.side || (!u.s && u.kind !== 'worker') || this.sides[0].seen.has(u.id)
    );
  }
  get time() {
    return this.tick * dt;
  }
  event(type, u, more = {}) {
    if (!this.fast) this.fx.push({ type, x: u.x, y: u.y, id: u.id, side: u.side, t: this.time, ...more });
  }
  quote(i, a) {
    validate(a);
    const b = this.sides[i];
    let cost = [0, 0, 0],
      time = 0,
      model,
      count,
      pad;
    if (a.type === 'design') {
      model = project(b, a, this.level);
      const s = model.s;
      count = a.count || 3;
      cost = [s.metal * count, s.comp * count, s.gems * count];
      time = s.time * count;
    } else if (a.type === 'worker') {
      cost = [85, 15, 0];
      time = 5;
    }
    if (a.type === 'build') {
      const k = a.building;
      cost = costs[k].slice(0, 3);
      time = costs[k][3];
      pad = b.pads.find(
        (p) =>
          p.zone === a.zone &&
          !this.units.some((t) => !t.s && t.kind !== 'worker' && t.hp > 0 && dist(t, p) < 5),
      );
    }
    let error =
      b.metal < cost[0]
        ? 'Не хватает металла'
        : b.comp < cost[1]
          ? 'Не хватает компонентов'
          : b.gems < cost[2]
            ? 'Не хватает кристаллов'
            : '';
    if (
      count &&
      (!b.factories.length || b.queue.length + count > 24 || b.army.length + b.queue.length + count > 48)
    )
      error = !b.factories.length ? 'Нужен завод' : 'Очередь заполнена';
    if (a.type === 'worker' && (b.workerTime || b.workers.length >= 10))
      error = 'Штаб занят или достигнут лимит';
    if (a.type === 'build') {
      if (this.level < unlock[a.building]) error = 'Недоступно на этом уровне';
      else if (!pad) error = 'Нет площадки в секторе';
      else if (b.builds.length >= 2) error = 'Уже идут две стройки';
    }
    if (a.type === 'reserve' && this.level < 4) error = 'Кристаллы с уровня 4';
    return { cost, time, model, count, error, pad };
  }
  execute(i, a) {
    const b = this.sides[i],
      q = this.quote(i, a);
    if (this.winner !== null || q.error) return false;
    b.metal -= q.cost[0];
    b.comp -= q.cost[1];
    b.gems -= q.cost[2];
    if (a.type === 'design') {
      const d = q.model.d;
      if (Object.keys(parts).some((k) => d[k] !== b.design[k])) b.version = (b.version || 1) + 1;
      b.design = { ...d };
      b.repeat = !!a.repeat;
      b.batch = q.count;
      for (let j = 0; j < q.count; j++)
        b.queue.push({ d: { ...d }, version: b.version || 1, time: q.model.s.time, left: q.model.s.time });
    } else if (a.type === 'tactic') {
      for (const k of ['plan', 'target', 'shape', 'retreat']) if (a[k] != null) b[k] = a[k];
    } else if (a.type === 'build') {
      let u = this.add(
        i,
        kinds[a.building],
        q.pad.x,
        q.pad.y,
        [550, 390, 350, 380, 320, 340, 400, 440][a.building],
      );
      u.build = { duration: q.time, work: 0, crew: a.crew || 1, cost: q.cost };
      this.refresh(b);
    } else if (a.type === 'worker') b.workerTime = 5;
    else if (a.type === 'stop') b.repeat = false;
    else if (a.type === 'reserve') b.reserve = a.amount;
    return true;
  }
  cancel(b, u) {
    if (!u?.build || u.side !== b.id || u.hp <= 0) return false;
    b.metal += Math.floor(u.build.cost[0] * 0.75);
    b.comp += Math.floor(u.build.cost[1] * 0.75);
    b.gems += Math.floor(u.build.cost[2] * 0.75);
    u.hp = 0;
    this.refresh(b);
    return true;
  }
  construct(b) {
    for (let w of b.workers) if (w.job && (!w.job.build || w.job.hp <= 0)) w.job = null;
    for (let u of b.builds) {
      let job = u.build,
        assigned = b.workers.filter((w) => w.job === u);
      if (assigned.length < job.crew) {
        const score = (w) => w.load * 3 + dist(w, u);
        const free = b.workers.filter((w) => !w.job).sort((a, b) => score(a) - score(b));
        for (let w of free.slice(0, job.crew - assigned.length)) {
          w.job = u;
          assigned.push(w);
        }
      }
      const near = assigned.filter((w) => dist(u, w) <= 3 && this.tick - w.last >= 50).length;
      job.work += dt * [0, 1, 1.6][near];
      if (job.work >= job.duration) {
        u.build = null;
        for (let w of assigned) w.job = null;
        this.event('spawn', u);
      }
    }
  }
  think(b) {
    if (this.level) {
      let rank = b.rank;
      if (this.time > 45 && b.workers.length < 3 && !b.workerTime && b.comp >= 40)
        this.execute(b.id, { type: 'worker' });
      if (this.time > 90 && this.level >= 5 && this.tick % 1200 === 0 && b.intel.seen === 0) b.plan = 0;
      const owns = (k) => b.sites.some((t) => t.kind === k);
      if (this.time > 12 && this.level >= 2 && b.metal > 205 && !owns('turret'))
        this.execute(b.id, { type: 'build', building: 2, zone: rank === 5 ? 0 : 1 });
      if (this.time > 35 && this.level >= 3 && b.metal > 230 && !owns('dock'))
        this.execute(b.id, { type: 'build', building: 3, zone: 0 });
      if (rank >= 7) b.target = 2;
      if (rank === 5 && b.intel?.seen >= 5) b.plan = 1;
      if (rank >= 4 && b.intel?.lastModel?.gun === 1 && b.intel.seen > 4) b.shape = 1;
      if (b.queue.length < Math.max(2, b.factories.length * 2)) {
        const gun =
          rank === 1 ? 0 : rank < 3 ? +(b.serial % 3 === 0) : rank === 3 ? +(b.serial % 2 === 0) : 1;
        const chassis = rank === 1 ? 0 : rank >= 4 && b.gems >= 40 && b.serial % 3 === 0 ? 2 : 1;
        this.execute(b.id, {
          type: 'design',
          chassis,
          gun,
          armor: rank < 2 ? 0 : rank === 2 ? +(b.serial % 2 === 0) : 1,
          count: 1,
        });
      }
      return;
    }
    if (b.queue.length <= 1)
      this.execute(b.id, {
        type: 'design',
        chassis: this.time > 35 ? 1 : 0,
        gun: b.serial % 3 ? 0 : 1,
        armor: this.time > 55 ? 1 : 0,
        count: 2,
      });
  }
  economy(b) {
    const f = b.factor;
    if (this.tick % 20 === 0) {
      b.income = b.workers.length;
      if (b.comp < 220 && b.metal > 18) {
        b.metal -= 4;
        b.comp += Math.min(220 - b.comp, Math.ceil(5 * f));
      }
      if (b.repeat && b.queue.length < 2) {
        if (this.level >= 6 && !b.lab && stats(b.design, this.level).advanced) b.repeat = false;
        else this.execute(b.id, { type: 'design', repeat: 1, count: b.batch });
      }
      if (b.id || this.spectate || this.auto) this.think(b);
    }
    if (!b.workers.length && !b.workerTime) b.workerTime = 6;
    if (b.workerTime) {
      b.workerTime -= dt;
      if (b.workerTime <= 0) {
        this.worker(b);
        b.workerTime = 0;
      }
    }
    for (let j = b.factories.length - 1; j >= 0; j--) {
      let item = b.queue[j],
        p = b.factories[j];
      if (item && (item.left -= dt * f) <= 0) {
        this.spawn(b, item.d, p.x + (b.id ? -3 : 4), p.y + 3).version = item.version;
        b.queue.splice(j, 1);
      }
    }
  }
  move(u, p, speed, stop = 0) {
    if (this.level) {
      let i = cell(p.x, p.y),
        j = this.map.nearest(i, 1 + (u.d?.chassis === 2));
      if (i !== j) p = pos((j % 100) + 0.5, Math.floor(j / 100) + 0.5);
    }
    if (dist(u, p) <= stop + 0.02) return true;
    if (this.level) {
      let via = this.map.route(u, p, this.tick);
      if (via) {
        p = via;
        stop = 0;
        u.routing = true;
      }
      if (this.map.tiles[cell(u.x, u.y)] === 3) speed *= u.d?.chassis === 2 ? 0.4 : 0.5;
    }
    const r = dist(u, p);
    if (r < 0.001) return false;
    let k = Math.min(r - stop, speed * dt) / r;
    u.x += (p.x - u.x) * k;
    u.y += (p.y - u.y) * k;
    u.moving = true;
    if (Math.abs(p.x - u.x) > 0.3) u.face = Math.sign(p.x - u.x);
    return false;
  }
  mine(w, b) {
    let mine = this.mines[(b.id ? 2 : 0) + (w.slot % 2)];
    let base = { x: b.factory.x + ((w.slot % 4) - 2) * 2.5, y: b.factory.y + 4 };
    if (this.level && b.id) base = pos(b.hq.x + ((w.slot % 4) - 2) * 2.5, b.hq.y + 6);
    if (b.factory.hp <= 0) base = b.factories[0] || b.hq;
    let depots = b.online.filter((u) => u.kind === 'depot');
    if (!w.load && !w.dig) {
      const far = depots.length && w.slot % 2 === 0;
      w.gem = this.level >= 4 && b.gems < b.reserve && b.workers.length >= 2 && w === b.workers[0];
      w.source = w.gem
        ? closest(this.mines.slice(6), w)
        : far
          ? closest(this.mines.slice(4, 6), depots[0])
          : mine;
    }
    mine = w.source || mine;
    base = closest([base, ...depots], w);
    if (this.tick - w.last < 50) {
      this.move(w, b.hq, 6, 3);
      return;
    }
    if (w.job) {
      this.move(w, w.job, 5, 2.4);
      return;
    }
    if (w.load) {
      if (this.move(w, base, 5 * b.factor, 1.5)) {
        const amount = w.gem ? w.load : Math.round(w.load * b.mult);
        if (w.gem) b.gems += amount;
        else b.metal += amount;
        this.event('gain', w, { amount, gem: w.gem });
        w.load = 0;
        w.gem = false;
      }
    } else if (this.move(w, mine, 5 * b.factor, 2)) {
      w.dig = (w.dig || 0) + dt * b.factor;
      if (w.dig >= (w.gem ? 4.8 : 2.4)) {
        w.load = w.gem ? 25 : 34;
        w.dig = 0;
      }
    }
  }
  battle(u, b, e) {
    const s = u.s,
      dir = b.id ? -1 : 1,
      plan = b.plan;
    u.heat = Math.max(0, u.heat - dt * 14);
    if (u.heat < 20) u.hot = false;
    if (dist(u, b.hq) < 6) u.hp = Math.min(u.max, u.hp + dt * 11);
    if (b.retreat && (u.hp / u.max) * 100 < b.retreat) u.retreat = true;
    if (u.retreat && u.hp > 0.9 * u.max) u.retreat = false;
    if (plan === 3 || u.retreat) {
      this.move(u, closest([b.hq, ...b.docks], u), s.speed * 1.35, 4);
      return;
    }
    let goal = e.hq,
      lane = u.lane * (b.shape === 2 ? 0.24 : 1);
    if (u.guard) goal = pos(b.hq.x + dir * 6, b.hq.y + lane * 0.4);
    else if (plan === 2) goal = pos(b.hq.x + dir * 11, b.hq.y + lane);
    else if (plan === 5) goal = closest(b.workers, u) || b.hq;
    else if (plan === 4 && dir * (e.hq.x - u.x) > 14) goal = pos(e.hq.x - dir * 9, b.id ? 5 : 53);
    else if (dist(u, e.hq) > 29) goal = pos(e.hq.x - dir * (b.shape === 1 ? Math.abs(lane) : 5), 30 + lane);
    let target = null,
      score = 1e5;
    for (const t of e.all) {
      if (t.hp <= 0 || !b.seen.has(t.id) || (u.guard && dist(t, b.hq) > 18)) continue;
      let r = dist(u, t);
      if (r > Math.max(19, s.range + 2)) continue;
      let v = r + (t.kind === 'worker' ? 3 : !t.s ? 6 : 0);
      if (((b.target === 1 || plan === 4) && t.kind === 'worker') || (b.target === 2 && t.kind === 'hq'))
        v -= 17;
      if (b.target === 3) v += (t.hp / t.max) * 12;
      if (v < score) {
        score = v;
        target = t;
      }
    }
    if (target) {
      let r = dist(u, target);
      if (r <= s.range + 0.05 && (u.d.gun === 4 || this.map.clear(u, target))) {
        u.face = target.x >= u.x ? 1 : -1;
        if (plan === 1 && r < s.range * 0.7 && Math.abs(u.x - b.hq.x) > 8) this.move(u, b.hq, s.speed * 0.7);
        if (!u.hot && u.cool <= 0 && (!u.moving || u.d.gun < 3)) this.fire(u, target, s.damage, s.cd, s.heat);
        return;
      }
      if ((!u.guard || dist(u, b.hq) < 10) && (plan !== 4 || target.kind === 'worker')) goal = target;
    }
    this.move(u, goal, s.speed, goal === target ? (this.map.clear(u, target) ? s.range - 0.1 : 0) : 3);
  }
  fire(u, t, power, cd, heat) {
    u.cool = cd;
    u.heat += heat;
    if (u.heat >= 90) u.hot = true;
    let hit = power * (this.level ? 1 : t.s ? 0.5 : t.kind === 'hq' ? 0.65 : 0.86);
    if (t.d && t.d.armor === 1 && t.face * (u.x - t.x) > 0) hit *= 0.79;
    if (t.d && t.d.armor === 2) hit *= 0.88;
    if (t.d && t.d.armor === 3 && hit > 25) hit *= 0.65;
    t.hp -= hit;
    t.last = this.tick;
    u.shot = this.tick;
    this.event('shot', u, { tx: t.x, ty: t.y, to: t.id, gun: u.kind === 'artillery' ? 4 : u.d?.gun });
    if (t.hp <= 0) {
      this.sides[u.side].kills++;
      this.event('boom', t);
      if (t.kind === 'hq') this.winner = u.side;
    }
  }
  step() {
    if (this.winner !== null) return;
    this.tick++;
    if (this.level)
      for (let u of this.units)
        if (u.s || u.kind === 'worker') {
          u.ox = u.x;
          u.oy = u.y;
        }
    this.fx = this.fx.filter((f) => this.time - f.t < 1.6);
    for (let b of this.sides) {
      this.refresh(b);
      this.construct(b);
      b.all = [b.hq, ...b.army, ...b.workers, ...b.sites];
      this.economy(b);
    }
    for (let b of this.sides) this.observe(b);
    for (let u of this.units) {
      if (u.hp <= 0) continue;
      let b = this.sides[u.side],
        e = this.sides[1 - u.side];
      if (this.level && this.tick % 45 === 0 && u.moving) {
        if (u.back && dist(u, u.back) < 1) {
          u.path = null;
          u.pushUntil = this.tick + 60;
        }
        u.back = pos(u.x, u.y);
      }
      u.routing = false;
      u.moving = false;
      u.cool -= dt;
      if (u.kind === 'worker') this.mine(u, b);
      if (u.s) this.battle(u, b, e);
      if (!u.build && u.kind === 'dock') {
        const patient = closest(
          b.army.filter((v) => v.hp > 0 && v.hp < v.max),
          u,
        );
        u.active = !!patient && dist(u, patient) < 7;
        if (u.active) patient.hp = Math.min(patient.max, patient.hp + 25 * dt * b.factor);
      }
      if (!u.build && ['hq', 'turret', 'artillery'].includes(u.kind) && u.cool <= 0) {
        const arc = u.kind === 'artillery',
          hq = u.kind === 'hq';
        const a = closest(
          (hq ? e.army : [...e.army, ...e.workers]).filter(
            (v) => v.hp > 0 && b.seen.has(v.id) && (arc || this.map.clear(u, v)),
          ),
          u,
        );
        if (a && dist(u, a) < (arc ? 28 : hq ? 14 : 15))
          this.fire(u, a, hq ? 18 : arc ? 58 : 21, hq ? 0.75 : (arc ? 1.9 : 0.6) / b.factor, 0);
      }
      if (this.winner !== null) break;
    }
    if (this.level)
      for (let u of this.units)
        if (u.s && this.map.clearance[cell(u.x, u.y)] >= 1 + (u.d.chassis === 2)) {
          u.ox = u.x;
          u.oy = u.y;
        }
    for (let b of this.sides)
      for (let [i, u] of b.army.entries()) {
        for (let j = 0; j < i; j++) {
          let t = b.army[j],
            dx = u.x - t.x,
            dy = u.y - t.y;
          if (Math.abs(dx) > 6 || Math.abs(dy) > 6) continue;
          let r = Math.hypot(dx, dy) || 0.01,
            gap = 4.2 + (u.d.chassis + t.d.chassis) * 0.65;
          if (r < gap) {
            let k = ((gap - r) * 0.09) / r;
            if (!dx && !dy) dy = 0.01;
            let ku = u.pushUntil > this.tick ? 0 : u.routing ? k * 0.12 : k,
              kt = t.pushUntil > this.tick ? 0 : t.routing ? k * 0.12 : k;
            u.x += ku * dx;
            u.y += ku * dy;
            t.x -= kt * dx;
            t.y -= kt * dy;
          }
        }
        u.x = clamp(u.x, 0.5, 99.5);
        u.y = clamp(u.y, 0.5, 59.5);
      }
    if (this.level)
      for (let u of this.units)
        if (u.s || u.kind === 'worker') {
          const index = cell(u.x, u.y),
            safe = this.map.nearest(index, 1 + (u.d?.chassis === 2));
          if (index !== safe) {
            if (u.ox != null && this.map.clearance[cell(u.ox, u.oy)] >= 1 + (u.d?.chassis === 2)) {
              u.x = u.ox;
              u.y = u.oy;
            } else {
              u.x = (safe % 100) + 0.5;
              u.y = Math.floor(safe / 100) + 0.5;
            }
          }
        }
    this.units = this.units.filter((u) => u.hp > 0);
  }
}

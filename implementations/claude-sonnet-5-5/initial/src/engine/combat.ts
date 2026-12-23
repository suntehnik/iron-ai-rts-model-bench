/** Поведение боевых роботов: исполняет тактический план (TacticRule), заданный игроком/агентом/правиловым ИИ. */
import { BUILDINGS, ECON } from './catalog.ts';
import { DT, type Game } from './game.ts';
import type { Building, TacticRule, Unit } from './types.ts';

type Ent = { id: number; x: number; y: number; radius: number; hp: number; isB: boolean; u?: Unit; b?: Building };

function entOf(g: Game, id: number, isB: boolean): Ent | null {
  if (isB) {
    const b = g.buildingById.get(id);
    return b && b.hp > 0 ? { id, x: b.x, y: b.y, radius: b.fp / 2, hp: b.hp, isB: true, b } : null;
  }
  const u = g.unitById.get(id);
  return u && u.hp > 0 ? { id, x: u.x, y: u.y, radius: u.radius, hp: u.hp, isB: false, u } : null;
}

function leashOK(g: Game, u: Unit, e: Ent, rule: TacticRule): boolean {
  if (u.garrison) {
    const hq = g.map.hq[u.side];
    return Math.hypot(e.x - hq.x, e.y - hq.y) < 20;
  }
  if (!u.committed && (rule.stance === 'hold' || rule.stance === 'defend')) {
    const r = g.rally[u.side];
    return Math.hypot(e.x - r.x, e.y - r.y) < 24 || Math.hypot(e.x - g.map.hq[u.side].x, e.y - g.map.hq[u.side].y) < 30;
  }
  return true;
}

function canHit(g: Game, u: Unit, e: Ent): boolean {
  if (!g.fog.seen(u.side, e.x, e.y)) return false;
  if (!u.arc && !g.map.los(u.x, u.y, e.x, e.y)) return false;
  return true;
}

function scoreTarget(g: Game, u: Unit, e: Ent, rule: TacticRule, d: number): number {
  let s = -d;
  if (e.isB) {
    s += e.b!.type === 'turret' || e.b!.type === 'arty' ? 6 : -2;
    if (rule.focus === 'buildings') s += 30;
  } else {
    const t = e.u!;
    if (t.kind === 'robot') {
      s += 10;
      if (t.lastHitT > g.time - 1 && Math.hypot(t.lastHitX - u.x, t.lastHitY - u.y) < 1) s += 0;
      if (rule.focus === 'weakest') s += (1 - t.hp / t.maxHp) * 20 - t.hp * 0.04;
      if (rule.focus === 'strongest') s += t.maxHp * 0.05;
      if (rule.focus === 'ranged' && !t.melee && t.range >= 9) s += 14;
    } else {
      s += 2;
      if (rule.focus === 'workers') s += 30;
    }
  }
  return s;
}

function scan(g: Game, u: Unit, rule: TacticRule): Ent | null {
  const acq = u.melee ? 14 : Math.max(12, u.range + 4);
  let best: Ent | null = null, bs = -Infinity;
  g.nearbyUnits(u.x, u.y, acq, (o) => {
    if (o.side === u.side || o.hp <= 0) return;
    const d = Math.hypot(o.x - u.x, o.y - u.y);
    if (d > acq) return;
    if (u.minRange > 0 && d < u.minRange * 0.5) { /* слишком близко — всё равно цель */ }
    const e: Ent = { id: o.id, x: o.x, y: o.y, radius: o.radius, hp: o.hp, isB: false, u: o };
    if (!canHit(g, u, e) && !(u.melee || d <= u.range + 6)) return;
    if (!g.fog.seen(u.side, o.x, o.y)) return;
    const sc = scoreTarget(g, u, e, rule, d);
    if (sc > bs) { bs = sc; best = e; }
  });
  for (const b of g.buildings) {
    if (b.side === u.side || b.hp <= 0) continue;
    const d = Math.hypot(b.x - u.x, b.y - u.y) - b.fp / 2;
    if (d > acq) continue;
    if (!g.fog.seen(u.side, b.x, b.y)) continue;
    const e: Ent = { id: b.id, x: b.x, y: b.y, radius: b.fp / 2, hp: b.hp, isB: true, b };
    const sc = scoreTarget(g, u, e, rule, d);
    if (sc > bs) { bs = sc; best = e; }
  }
  return best;
}

function healSite(g: Game, u: Unit): Building | null {
  let best: Building | null = null, bd = Infinity;
  for (const b of g.buildings) {
    if (b.side !== u.side || !b.done || b.hp <= 0) continue;
    if (b.type !== 'dock' && b.type !== 'hq') continue;
    const d = Math.hypot(b.x - u.x, b.y - u.y) + (b.type === 'hq' ? 6 : 0);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function fire(g: Game, u: Unit, e: Ent): void {
  u.cd = u.cooldown;
  u.face = Math.atan2(e.y - u.y, e.x - u.x);
  g.emit({ t: 'shot', x: u.x, y: u.y, tx: e.x, ty: e.y, weapon: u.design!.weapon, side: u.side, arc: u.arc });
  if (u.arc) {
    g.pending.push({ t: g.time + 0.9, x: e.x, y: e.y, dmg: u.damage, ap: u.ap, splash: u.splash, side: u.side, vsB: u.vsBuilding, fx: u.x, fy: u.y });
    return;
  }
  g.emit({ t: 'hit', x: e.x, y: e.y, big: u.damage > 20 });
  if (e.isB) g.damageBuilding(e.b!, u.damage, u.ap, u.vsBuilding, u.x, u.y, u.side);
  else g.damageUnit(e.u!, u.damage, u.ap, u.x, u.y, u.side);
}

function objectivePoint(g: Game, u: Unit, rule: TacticRule): { x: number; y: number; key: string } {
  const en = u.side === 0 ? 1 : 0;
  const hq = g.map.hq[en];
  if (rule.stance === 'raid' || rule.objective === 'mines') {
    let best: { x: number; y: number; id: number } | null = null, bd = Infinity;
    for (const d of g.map.deposits) {
      if (d.kind !== 'metal' || d.amount <= 0) continue;
      const dist = Math.hypot(d.x - hq.x, d.y - hq.y);
      // добывающая зона противника — месторождения, ближайшие к его штабу
      const near = d.region === (en === 0 ? 'base0' : 'base1') ? 0 : 40;
      if (dist + near < bd) { bd = dist + near; best = { x: d.x, y: d.y, id: d.id }; }
    }
    if (best) return { x: best.x, y: best.y, key: 'dep' + best.id };
  }
  if (rule.objective === 'center') return { x: 50, y: 30, key: 'center' };
  return { x: hq.x, y: hq.y, key: 'hq' + en };
}

export function robotAI(g: Game, u: Unit): void {
  const rule = g.ruleFor(u);
  const was = u.moving;
  u.moving = false;
  u.cd -= DT;
  const hq = g.map.hq[u.side];
  const maxHpFrac = u.hp / u.maxHp;

  // ── отступление на ремонт ──
  if (!u.retreating && !u.garrison && rule.retreatHp > 0 && maxHpFrac < rule.retreatHp && g.buildings.some((b) => b.side === u.side && b.type === 'hq')) {
    u.retreating = true;
    u.target = -1;
  }
  if (rule.stance === 'retreat' && !u.garrison) u.retreating = true;
  if (u.retreating) {
    const site = healSite(g, u);
    if (site) {
      const near = Math.hypot(site.x - u.x, site.y - u.y) <= site.fp / 2 + (site.type === 'hq' ? 4 : 5);
      if (!near) g.goTo(u, site.x, site.y, 'site' + site.id, site.fp / 2 + 3);
      else if (site.type === 'hq') u.hp = Math.min(u.maxHp, u.hp + ECON.hqRepair * DT);
      if (u.hp >= u.maxHp * 0.85 && rule.stance !== 'retreat') u.retreating = false;
    } else if (rule.stance !== 'retreat') u.retreating = false;
    // отступая, можно отстреливаться по цели в зоне досягаемости
    if (u.cd <= 0) {
      const e = scan(g, u, rule);
      if (e && Math.hypot(e.x - u.x, e.y - u.y) <= u.range + e.radius && canHit(g, u, e)) fire(g, u, e);
    }
    finish(u, was);
    return;
  }

  // ── цель ──
  let tgt: Ent | null = u.target >= 0 ? entOf(g, u.target, u.targetIsBuilding) : null;
  if (tgt) {
    const d = Math.hypot(tgt.x - u.x, tgt.y - u.y);
    if (d > (u.melee ? 20 : u.range + 8) + tgt.radius || !g.fog.seen(u.side, tgt.x, tgt.y) || !leashOK(g, u, tgt, rule)) tgt = null;
  }
  if (!tgt && g.tick >= u.scanAt) {
    u.scanAt = g.tick + 4 + (u.id % 3);
    const c = scan(g, u, rule);
    if (c && leashOK(g, u, c, rule)) tgt = c;
  } else if (tgt && g.tick >= u.scanAt + 6 && !tgt.isB) {
    // периодически перепроверяем приоритеты
    u.scanAt = g.tick + 10;
    const c = scan(g, u, rule);
    if (c && leashOK(g, u, c, rule) && c.id !== tgt.id) tgt = c;
  }
  u.target = tgt ? tgt.id : -1;
  u.targetIsBuilding = !!tgt?.isB;

  if (tgt) {
    const d = Math.hypot(tgt.x - u.x, tgt.y - u.y);
    const reach = u.range + tgt.radius;
    const los = u.arc || g.map.los(u.x, u.y, tgt.x, tgt.y);
    const inRange = d <= reach && d >= u.minRange && los;
    if (inRange) {
      u.face = Math.atan2(tgt.y - u.y, tgt.x - u.x);
      // отход от целей, подошедших слишком близко (дальнобойные при "long")
      let moved = false;
      if (!u.melee && (rule.range === 'long' || u.arc) && !tgt.isB && d < Math.max(u.minRange * 1.15, u.range * 0.4) && u.speed >= (tgt.u?.speed ?? 0) * 0.85) {
        const bx = u.x + ((u.x - tgt.x) / (d || 1)) * 3, by = u.y + ((u.y - tgt.y) / (d || 1)) * 3;
        if (g.map.walkable(bx, by)) { g.moveToward(u, bx, by, 0.8); moved = true; }
      }
      if (!moved && (!u.needsStop || u.stillT >= 0.8)) { if (u.cd <= 0) fire(g, u, tgt); }
    } else if (d < u.minRange && !tgt.isB) {
      const bx = u.x + ((u.x - tgt.x) / (d || 1)) * 3, by = u.y + ((u.y - tgt.y) / (d || 1)) * 3;
      if (g.map.walkable(bx, by)) g.moveToward(u, bx, by, 0.9);
    } else {
      // сближение
      let stop = Math.max(0.6, reach * 0.88);
      if (!u.melee && rule.range === 'close') stop = Math.max(2.5, reach * 0.55);
      if (u.arc && !los) stop = reach * 0.9;
      const key = tgt.isB ? 'tgt' + tgt.id : null;
      g.goTo(u, tgt.x, tgt.y, key, stop, cohesion(g, u, rule, true));
    }
    finish(u, was);
    return;
  }

  // ── нет цели: движение по замыслу ──
  if (u.garrison) {
    const ox = hq.x + (u.side === 0 ? 8 : -8) + Math.cos(u.id) * 3, oy = hq.y + Math.sin(u.id * 1.7) * 6;
    g.goTo(u, ox, oy, null, 1.5);
  } else if (u.committed && rule.stance === 'advance' && g.homeThreat[u.side] && Math.hypot(u.x - hq.x, u.y - hq.y) < 38 && rule.stance === 'advance') {
    // база атакована, а мы ещё в своей половине карты: возвращаемся отбивать
    const th = g.homeThreat[u.side]!;
    g.goTo(u, th.x, th.y, null, 3);
  } else if (u.committed && (rule.stance === 'advance' || rule.stance === 'raid')) {
    const o = objectivePoint(g, u, rule);
    g.goTo(u, o.x, o.y, o.key, rule.objective === 'center' && rule.stance !== 'raid' ? 4 : 2, cohesion(g, u, rule, false));
  } else {
    // сбор/оборона: охрана добытчиков или стоим на точке сбора
    const al = rule.escort ? g.alerts[u.side].find((a) => Math.hypot(a.x - u.x, a.y - u.y) < 50) : undefined;
    if (al) g.goTo(u, al.x, al.y, null, 4);
    else {
      const r = rule.stance === 'defend' ? { x: (g.rally[u.side].x + hq.x) / 2, y: hq.y } : g.rally[u.side];
      const a = (u.id * 2.399) % (Math.PI * 2), rad = 2 + (u.id % 5) * 1.1;
      g.goTo(u, r.x + Math.cos(a) * rad, r.y + Math.sin(a) * rad, 'rally' + u.side + rule.stance, 1.5);
    }
  }
  finish(u, was);
}

function finish(u: Unit, _was: boolean): void {
  u.stillT = u.moving ? 0 : u.stillT + DT;
}

/** Множитель скорости для сплочённости строя: быстрые не отрываются, дальнобойные не вырываются вперёд прикрытия. */
function cohesion(g: Game, u: Unit, rule: TacticRule, hasTarget: boolean): number {
  if (!u.committed || rule.stance !== 'advance' || hasTarget) return 1;
  const e = g.map.hq[u.side === 0 ? 1 : 0];
  const prog = Math.hypot(u.x - e.x, u.y - e.y);
  const ranged = u.tags.includes('ranged') || u.tags.includes('artillery');
  if (ranged && rule.formation === 'screen' && g.hasFront[u.side]) return prog < g.frontMin[u.side] + 1.5 ? 0.05 : 1;
  const tight = rule.formation === 'tight' ? 4 : rule.formation === 'spread' ? 12 : 7;
  if (prog < g.frontMed[u.side] - tight) return 0.4;
  return 1;
}

export { BUILDINGS };

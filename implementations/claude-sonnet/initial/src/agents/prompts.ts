import type { World, Team, Lang, GroupSel, DesignStats } from '../sim/types.ts';
import { SLOT_IDS } from '../sim/types.ts';
import { PARTS, BUILDINGS, levelDef } from '../sim/data.ts';
import { computeStats, catalogLine, partAvailability, matchesGroup } from '../sim/design.ts';
import { teamPower, popCap, popUsed } from '../sim/core.ts';
import { hasRadar } from '../sim/vision.ts';
import { estimateTokens } from './providers.ts';

const LANG_NAME: Record<Lang, string> = { ru: 'Russian', en: 'English', it: 'Italian' };

const PROTOCOL = `Reply with ONE JSON object only: {"say":"<1-2 short sentences to the player in the player's language>","actions":[...]}. No markdown.
You never move robots and never grant bonuses; you only emit actions from the list below. The game engine validates and executes them.`;

export function engineerSystem(w: World, team: Team, lang: Lang): string {
  const ts = w.teams[team];
  const cat = PARTS.filter(p => partAvailability(p, ts).ok).map(catalogLine).join('; ');
  return `You are the ENGINEER agent of a robot RTS (production + designer). Answer in ${LANG_NAME[lang]}.
${PROTOCOL}
Slots: ${SLOT_IDS.join(', ')}. Design changes apply to the NEXT batches only. Trade-offs: mass, volume, power draw, heat; heavy weapons need heavy chassis; stationary weapons fire only when stopped.
Actions: {"type":"design.set","template":"t1","parts":{slot:partId}} | {"type":"design.cost_limit","maxIncreasePct":N|null} | {"type":"template.select","template":id} | {"type":"template.mix","weights":{"t1":2,"t2":1}} | {"type":"batch.queue","template":id,"count":1-10} | {"type":"production.auto","enabled":bool,"batchSize":N} | {"type":"build","building":power|factory|fabricator|turret|dock|radar|depot|lab,"site":base|forward|north|south} | {"type":"economy.crystal_reserve","amount":N} | {"type":"economy.harvesters","target":N} | {"type":"queue.cancel"}
If the request is contradictory, pick a concrete compromise and explain it in "say". If unclear, ask a short question with empty actions.
Parts: ${cat}`;
}

export function commanderSystem(w: World, team: Team, lang: Lang): string {
  return `You are the COMMANDER agent of a robot RTS (tactics). Answer in ${LANG_NAME[lang]}.
${PROTOCOL}
Action: {"type":"plan.set","group":all|light|medium|heavy|ranged|melee|artillery,"stance":advance|hold|defend|retreat|raid,"range":default|close|max,"target":nearest|weakest|ranged|heavy|harvesters|buildings,"retreatHp":0-0.6,"formation":line|column|spread} (omitted fields keep their value) | {"type":"plan.clear"}.
Later orders for narrower groups override "all". You see only what the fog of war shows; enemy counts are not exact unless a radar tower stands.`;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

function statsLine(s: DesignStats): Record<string, unknown> {
  return { hp: s.hp, arF: s.armorFront, arB: s.armorBody, spd: r1(s.speed), rng: s.range, dps: Math.round(s.dps), cost: [s.cost.m, s.cost.c, s.cost.x], t: r1(s.buildTime), ok: s.valid ? 1 : 0 };
}

export function mapLine(w: World, lang: Lang): string { return w.map.desc[lang]; }

export function intelLine(w: World, team: Team): string {
  const intel = w.intel[team];
  const now = w.time;
  if (hasRadar(w, team)) {
    const enemy = w.units.filter(u => u.team !== team && u.kind === 'robot');
    const by: Record<string, number> = {};
    for (const u of enemy) by[u.stats.cls] = (by[u.stats.cls] ?? 0) + 1;
    const f = w.buildings.find(b => b.team !== team && b.kind === 'factory' && b.queue[0]);
    return `RADAR exact: ${JSON.stringify(by)}; enemy factory builds: ${f ? f.queue[0].design.chassis + '/' + f.queue[0].design.weapon : 'idle'}`;
  }
  const seen = [...intel.seen.values()].filter(s => now - s.t < 90);
  const by: Record<string, number> = {};
  let last = 0;
  for (const s of seen) { by[s.cls] = (by[s.cls] ?? 0) + 1; last = Math.max(last, s.t); }
  if (!seen.length) return intel.lastContact < 0 ? 'no enemy seen yet' : `no enemy in sight, last contact ${Math.round(now - intel.lastContact)}s ago`;
  return `seen ${JSON.stringify(by)}, last contact ${Math.round(now - last)}s ago, positions are not exact`;
}

function recentEvents(w: World, team: Team): string[] {
  return w.log.filter(e => w.time - e.t < 60 && (e.team === team || e.team === -1)).slice(-6).map(e => `${Math.round(w.time - e.t)}s ago ${e.code}${e.params ? ':' + Object.values(e.params).join('/') : ''}`);
}

export function engineerState(w: World, team: Team, lang: Lang): string {
  const ts = w.teams[team];
  const pw = teamPower(w, team);
  const built: Record<string, number> = {};
  for (const b of w.buildings) if (b.team === team) built[b.kind] = (built[b.kind] ?? 0) + (b.built ? 1 : 0);
  const free = (z: string): number => w.map.pads.filter(p => (p.owner === team || p.owner === -1) && w.padUse[p.id] === undefined && (z === 'any' || p.zone === z)).length;
  const st = {
    lvl: w.level, t: Math.round(w.time), lang,
    res: { m: Math.round(ts.metal), c: Math.round(ts.comp), x: Math.round(ts.crystal) }, pwr: [pw.supply, pw.demand], pop: [popUsed(w, team), popCap(w, team)],
    sel: w.cache.sel[team], costLimitPct: ts.costLimitPct, auto: ts.autoProd, batch: ts.batchSize, crystalReserve: ts.crystalReserve,
    tpl: ts.templates.map(t => ({ id: t.id, mix: t.weight, parts: SLOT_IDS.map(s => t.design[s].replace(/^[a-z]+_/, '')).join(','), st: statsLine(computeStats(t.design)) })),
    bld: { built, canBuild: ts.unlockedBuildings.filter(k => k !== 'hq' && k !== 'artillery'), cost: Object.fromEntries(ts.unlockedBuildings.filter(k => k !== 'hq' && k !== 'artillery').map(k => [k, BUILDINGS[k].cost.m])), freePads: { base: free('base'), forward: free('forward') } },
    harvesters: w.units.filter(u => u.team === team && u.kind === 'harvester').length, harvTarget: ts.harvesterTarget,
    queue: w.buildings.filter(b => b.team === team && b.kind === 'factory').map(b => b.queue.length),
    map: mapLine(w, lang), intel: intelLine(w, team), ev: recentEvents(w, team),
  };
  return JSON.stringify(st);
}

export function commanderState(w: World, team: Team, lang: Lang): string {
  const ts = w.teams[team];
  const groups: GroupSel[] = ['light', 'medium', 'heavy', 'ranged', 'melee', 'artillery'];
  const mine = w.units.filter(u => u.team === team && u.kind === 'robot');
  const army: Record<string, { n: number; hp: number }> = {};
  for (const g of groups) {
    const us = mine.filter(u => matchesGroup(u.stats, g));
    if (us.length) army[g] = { n: us.length, hp: Math.round((us.reduce((s, u) => s + u.hp / u.maxHp, 0) / us.length) * 100) };
  }
  const L = levelDef(w.level);
  const st = {
    lvl: w.level, t: Math.round(w.time), lang, army, total: mine.length,
    plan: ts.plan.length ? ts.plan : 'auto-wave', wave: ts.waveGo ? 'advancing' : 'gathering',
    harvesters: w.units.filter(u => u.team === team && u.kind === 'harvester').length,
    docks: w.buildings.filter(b => b.team === team && b.kind === 'dock' && b.built).length,
    map: mapLine(w, lang), intel: intelLine(w, team), ev: recentEvents(w, team),
    ...(team === 1 ? { doctrine: L.doctrine } : {}),
  };
  return JSON.stringify(st);
}

export function promptTokens(system: string, user: string): number { return estimateTokens(system + user); }

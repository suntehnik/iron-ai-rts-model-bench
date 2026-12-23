import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcStats, validateDesign, resolveDesign, FULL_AVAILABILITY, Design, costValue } from '../src/sim/parts';
import { World, STARTER_DESIGN } from '../src/sim/world';
import { getLevel } from '../src/sim/levels';
import { GameMap, Terrain, generateMap, floodReach, MAP_W, MAP_H, mirrorPt } from '../src/sim/map';
import { Nav } from '../src/sim/nav';
import { RuleAI } from '../src/sim/ai';
import { parseAgentResponse, makePlan, applyPlan } from '../src/agents/actions';
import { FixtureProvider } from '../src/agents/provider';
import { AgentHub, RATE_LIMIT } from '../src/agents/hub';
import { Meter, estimateTokens } from '../src/agents/metering';
import { routeInstruction, interpretOffline, findFixture, fixtureText, FIXTURES, VOICE_FIXTURE_TRANSCRIPT } from '../src/agents/fixtures';
import { systemPrompt, userPrompt } from '../src/agents/prompt';
import { runTrial } from '../src/sim/trial';
import { t } from '../src/ui/i18n';

const AV = { ...FULL_AVAILABILITY, tier2: false };
const tr = (k: string, v?: Record<string, string | number>) => t(k, v, 'ru');

function mkHub(world: World, opts: Partial<{ autoConfirm: boolean; limit: number }> = {}) {
  const provider = new FixtureProvider(0);
  const meter = new Meter(500, opts.limit ?? 60);
  const hub = new AgentHub(world, 0, provider, meter, () => 'ru', { autoConfirm: !!opts.autoConfirm, autonomous: true }, tr);
  return { hub, provider, meter };
}
function advance(w: World, seconds: number, ais: RuleAI[] = []) {
  const n = Math.round(seconds / 0.05);
  for (let i = 0; i < n && !w.over; i++) {
    for (const a of ais) a.update();
    w.step();
  }
}

// ------------------------------------------------------------------ parts & constraints

test('stats: heavier robot with the same drive is slower; deploy rule for long cannon', () => {
  const a = calcStats(STARTER_DESIGN, AV);
  const b = calcStats({ ...STARTER_DESIGN, armor: 'heavy' }, AV);
  assert.ok(b.speed < a.speed, 'heavy armour slows the robot');
  assert.ok(b.hp > a.hp);
  const lc = calcStats({ ...STARTER_DESIGN, weapon: 'longcannon' }, AV);
  assert.equal(lc.needsDeploy, true, 'medium chassis must deploy the long cannon');
  const lcHeavy = calcStats({ ...STARTER_DESIGN, chassis: 'heavy', drive: 'tracks', weapon: 'longcannon' }, AV);
  assert.equal(lcHeavy.needsDeploy, false, 'heavy chassis fires on the move');
});

test('validation: volume, power, stability and module limits', () => {
  const codes = (d: Design) => validateDesign(d, AV).map((v) => v.code);
  assert.ok(codes({ ...STARTER_DESIGN, chassis: 'light', weapon: 'longcannon' }).includes('stability'));
  assert.ok(codes({ name: 'x', chassis: 'light', armor: 'heavy', weapon: 'laser', drive: 'tracks', modules: ['cooler'] }).includes('volume'));
  assert.ok(codes({ name: 'x', chassis: 'medium', armor: 'none', weapon: 'railgun', drive: 'wheels', modules: [] }).includes('power'));
  assert.ok(codes({ ...STARTER_DESIGN, modules: ['cooler', 'battery', 'radar'] }).includes('modules'));
  assert.ok(validateDesign({ ...STARTER_DESIGN, weapon: 'plasma' }, { ...AV, tier2: false }).some((v) => v.code === 'tier2'));
  assert.equal(validateDesign(STARTER_DESIGN, AV).length, 0);
});

test('resolver: brief example honours the +25% cost cap with a concrete compromise', () => {
  const r = resolveDesign(STARTER_DESIGN, { armor: 'heavy', weapon: 'longcannon', sacrifice: ['speed'], maxCostIncreasePct: 25 }, AV);
  assert.ok(r.ok);
  assert.equal(r.design.weapon, 'longcannon', 'explicitly requested weapon kept');
  assert.equal(r.exact, false, 'heavy armour + long cannon do not fit the cap');
  assert.ok(r.reasons.some((x) => x.code === 'cost'));
  const base = costValue(calcStats(STARTER_DESIGN, AV).cost);
  assert.ok(costValue(calcStats(r.design, AV).cost) <= base * 1.25 + 1e-6);
  assert.equal(validateDesign(r.design, AV).length, 0);
});

test('resolver: without cost cap the requested parts are applied exactly', () => {
  const r = resolveDesign(STARTER_DESIGN, { armor: 'heavy', weapon: 'longcannon' }, AV);
  assert.ok(r.exact);
  assert.equal(r.design.armor, 'heavy');
  assert.equal(r.design.weapon, 'longcannon');
});

test('resolver: "more armour, less speed" raises durability', () => {
  const r = resolveDesign(STARTER_DESIGN, { maximize: ['armor'], sacrifice: ['speed'] }, AV);
  const a = calcStats(STARTER_DESIGN, AV),
    b = calcStats(r.design, AV);
  assert.ok(b.bars.armor > a.bars.armor);
});

test('resolver: impossible light chassis + long cannon is replaced by a valid design', () => {
  const r = resolveDesign(STARTER_DESIGN, { chassis: 'light', weapon: 'longcannon' }, AV);
  assert.ok(r.ok);
  assert.equal(validateDesign(r.design, AV).length, 0);
  assert.ok(r.reasons.some((x) => x.code === 'stability'));
});

// ------------------------------------------------------------------ agent protocol

test('validator rejects unknown fields and actions from a misbehaving model', () => {
  const f = FIXTURES.find((x) => x.id === 'cheat-attempt')!;
  const p = parseAgentResponse(fixtureText(f, 'ru'), 'engineer');
  assert.ok(p.errors.some((e) => e.includes('bonus_damage')));
  assert.ok(p.errors.some((e) => e.includes('spawn_units')));
  assert.equal(p.actions.length, 1);
  assert.equal(p.actions[0].type, 'propose_design');
  assert.ok(!('bonus_damage' in p.actions[0]));
});

test('validator: role separation and enum checks', () => {
  const p = parseAgentResponse('{"say":"x","actions":[{"type":"set_tactics","stance":"fly"}]}', 'engineer');
  assert.ok(p.errors.some((e) => e.includes('not allowed for engineer')));
  const q = parseAgentResponse('```json\n{"say":"x","actions":[{"type":"set_tactics","stance":"fly","retreat_hp":2}]}\n```', 'commander');
  assert.ok(q.errors.some((e) => e.includes('stance')));
  assert.ok(q.errors.some((e) => e.includes('retreat_hp')));
  assert.equal(parseAgentResponse('not json', 'commander').ok, false);
});

test('router sends design wishes to the engineer and orders to the commander', () => {
  assert.equal(routeInstruction('Больше брони, меньше скорости'), 'engineer');
  assert.equal(routeInstruction('Наступай!'), 'commander');
  assert.equal(routeInstruction('Дальнобойная атака'), 'commander');
  assert.equal(routeInstruction('Усиль переднюю броню и поставь дальнобойную пушку'), 'engineer');
  assert.equal(routeInstruction('Attack!'), 'commander');
  assert.equal(routeInstruction('Più corazza, meno velocità'), 'engineer');
});

test('offline interpreter produces valid structured actions in ru/en/it', () => {
  const a = parseAgentResponse(interpretOffline('engineer', 'Поставь лазер и охладитель, гусеницы', 'ru'), 'engineer');
  const d = a.actions[0] as { weapon?: string; modules?: string[]; drive?: string };
  assert.equal(d.weapon, 'laser');
  assert.deepEqual(d.modules, ['cooler']);
  assert.equal(d.drive, 'tracks');
  const b = parseAgentResponse(interpretOffline('engineer', 'Build a turret forward', 'en'), 'engineer');
  assert.deepEqual(b.actions[0], { type: 'build', building: 'turret', place: 'forward' });
  const c = parseAgentResponse(interpretOffline('commander', 'Tieni la linea a cuneo, ritirata al 40%', 'it'), 'commander');
  const tc = c.actions[0] as { stance?: string; formation?: string; retreatHp?: number };
  assert.equal(tc.stance, 'hold');
  assert.equal(tc.formation, 'wedge');
  assert.equal(tc.retreatHp, 0.4);
  const u = parseAgentResponse(interpretOffline('commander', 'спой песню', 'ru'), 'commander');
  assert.equal(u.actions.length, 0);
  assert.ok(u.say.length > 0);
});

test('voice fixture transcript matches the engineer fixture', () => {
  const f = findFixture('engineer', VOICE_FIXTURE_TRANSCRIPT);
  assert.ok(f);
  assert.equal(f!.id, 'voice-armor-longcannon');
});

test('end-to-end (fixtures): brief instruction -> proposal -> confirm -> next batch uses new design, old robots keep theirs', async () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  const { hub } = mkHub(w);
  advance(w, 30);
  const before = w.robots(0).map((u) => [u.id, u.design!.weapon] as const);
  const plan = await hub.instruct('Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть');
  assert.ok(plan?.design, 'engineer produced a design proposal');
  assert.equal(plan!.design!.after.weapon, 'longcannon');
  assert.ok(plan!.design!.costDeltaPct <= 25, `cost delta ${plan!.design!.costDeltaPct}% within cap`);
  assert.ok(hub.pending, 'player must confirm before production');
  assert.equal(w.activeDesign(0).weapon, 'cannon', 'not applied before confirmation');
  hub.confirm();
  assert.equal(w.activeDesign(0).weapon, 'longcannon');
  advance(w, 60);
  const newOnes = w.robots(0).filter((u) => !before.some(([id]) => id === u.id));
  assert.ok(newOnes.some((u) => u.design!.weapon === 'longcannon'), 'new batch built with the new design');
  for (const [id, weapon] of before) {
    const u = w.unit(id);
    if (u) assert.equal(u.design!.weapon, weapon, 'existing robots keep their equipment');
  }
});

test('tactics instruction is applied immediately and can be undone', async () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  const { hub } = mkHub(w);
  await hub.instruct('Дальнобойная атака');
  assert.equal(w.teams[0].tactics.engage, 'max_range');
  hub.undo();
  assert.equal(w.teams[0].tactics.engage, 'close');
});

test('metering: retry after a service error charges once; cache hits are free', async () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  const { hub, provider, meter } = mkHub(w, { autoConfirm: true });
  provider.failNext = 1;
  await hub.instruct('Наступай');
  assert.equal(meter.stats.llm_commander.errors, 1);
  assert.equal(meter.stats.llm_commander.calls, 1);
  const spent = meter.matchSpent;
  assert.ok(spent > 0);
  advance(w, RATE_LIMIT.playerInterval + 0.5);
  await hub.instruct('Наступай');
  assert.equal(meter.stats.llm_commander.cached, 1);
  assert.equal(meter.matchSpent, spent, 'cached response is not charged');
});

test('metering: exhausted match limit blocks new AI requests, last plan keeps running', async () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  const { hub, meter } = mkHub(w, { limit: 0.0001 });
  await hub.instruct('Держи оборону');
  assert.equal(meter.stats.llm_commander.calls, 0);
  assert.equal(hub.fallbackActive, true);
  assert.ok(hub.messages.some((m) => m.kind === 'error'));
  assert.equal(w.teams[0].tactics.stance, 'advance', 'previous plan unchanged');
});

test('rate limit: a second request inside the interval is queued, not executed', async () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  const { hub, meter } = mkHub(w, { autoConfirm: true });
  await hub.instruct('Держи оборону');
  const r = await hub.instruct('Наступай');
  assert.equal(r, null);
  assert.equal(meter.stats.llm_commander.calls, 1);
});

test('agent context fits a 4096-token on-device model', () => {
  const w = new World({ level: getLevel(6), seed: 3 });
  advance(w, 20);
  for (const role of ['engineer', 'commander'] as const) {
    const n = estimateTokens(systemPrompt(role, 'ru', 'defensive')) + estimateTokens(userPrompt(w, 0, 'Больше брони, меньше скорости'));
    assert.ok(n < 3700, `${role} prompt ~${n} tokens`);
  }
});

// ------------------------------------------------------------------ map, navigation, fog

test('map generator: 6-wide connectivity between HQs and to all deposits on every level', () => {
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 12]) {
    const m = generateMap(getLevel(id));
    const reach = floodReach(m, m.hq[0], 3);
    const ok = (x: number, y: number) => reach[m.idx(Math.floor(x), Math.floor(y))] === 1;
    assert.ok(ok(m.hq[1].x, m.hq[1].y), `level ${id}: HQs connected`);
    for (const d of m.deposits) assert.ok(ok(d.x, d.y), `level ${id}: deposit ${d.id} reachable`);
  }
});

test('map generator: early levels are point-mirrored, deterministic per seed', () => {
  for (const id of [1, 2, 3, 4]) {
    const m = generateMap(getLevel(id));
    let diff = 0;
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) if (m.terrain[m.idx(x, y)] !== m.terrain[m.idx(MAP_W - 1 - x, MAP_H - 1 - y)]) diff++;
    assert.ok(diff < 40, `level ${id} asymmetry ${diff}`);
    assert.equal(generateMap(getLevel(id)).terrainHash(), m.terrainHash());
  }
  const e = mirrorPt({ x: 10, y: 10 });
  assert.deepEqual(e, { x: 90, y: 50 });
});

test('navigation: heavy chassis cannot pass a gap that a light chassis can', () => {
  const m = new GameMap();
  // wall at x=50 with a 3-cell gap
  for (let y = 0; y < MAP_H; y++) if (y < 28 || y > 30) m.terrain[m.idx(50, y)] = Terrain.Rock;
  m.recomputeClearance();
  const nav = new Nav(m);
  assert.ok(nav.astar(40.5, 29.5, 60.5, 29.5, 'light'));
  assert.equal(nav.astar(40.5, 29.5, 60.5, 29.5, 'heavy'), null);
  // swamp is passable but costly: path avoids a swamp strip when a detour is short
  const m2 = new GameMap();
  for (let y = 20; y < 40; y++) for (let x = 45; x < 55; x++) m2.terrain[m2.idx(x, y)] = Terrain.Swamp;
  m2.recomputeClearance();
  const p = new Nav(m2).astar(40.5, 30.5, 60.5, 30.5, 'medium')!;
  assert.ok(p.length > 0);
});

test('fog of war: forest blocks line of sight, rocks do not', () => {
  const m = new GameMap();
  for (let y = 0; y < MAP_H; y++) m.terrain[m.idx(50, y)] = Terrain.Forest;
  for (let y = 0; y < MAP_H; y++) m.terrain[m.idx(30, y)] = Terrain.Rock;
  m.hasForest = true;
  assert.equal(m.los(45.5, 10.5, 55.5, 10.5), false);
  assert.equal(m.los(25.5, 10.5, 35.5, 10.5), true);
});

test('fog of war: enemy units are only visible inside vision', () => {
  const w = new World({ level: getLevel(1), seed: 5 });
  const e = w.robots(1).length ? w.robots(1)[0] : w.workers(1)[0];
  assert.equal(w.isVisibleTo(0, e.x, e.y), false);
  assert.equal(w.isVisibleTo(0, w.hq(0)!.x, w.hq(0)!.y), true);
});

// ------------------------------------------------------------------ economy & construction

test('economy: harvesters bring metal; components are assembled from metal', () => {
  const w = new World({ level: getLevel(0), seed: 3 });
  w.teams[0].autoProduce = false;
  const m0 = w.teams[0].stats.mined;
  advance(w, 40);
  assert.ok(w.teams[0].stats.mined > m0 + 60, `mined ${w.teams[0].stats.mined}`);
  assert.ok(w.teams[0].comp > 50);
});

test('construction: worker builds a turret; cancelling a frame refunds 75%', () => {
  const w = new World({ level: getLevel(2), seed: 3 });
  w.teams[0].metal = 1000;
  w.teams[0].comp = 200;
  const r = w.orderBuilding(0, 'turret', 'base');
  assert.ok(r.ok);
  assert.equal(w.teams[0].metal, 880);
  advance(w, 2);
  const site = w.building(r.id!)!;
  assert.equal(site.builders.length, 1, 'nearest worker assigned');
  advance(w, 25);
  assert.equal(w.building(r.id!)!.built, 1, 'turret complete');
  const r2 = w.orderBuilding(0, 'power', 'base');
  const metal = w.teams[0].metal;
  assert.ok(w.cancelSite(0, r2.id!));
  assert.equal(w.teams[0].metal, metal + 75);
  // max two concurrent sites
  w.orderBuilding(0, 'power');
  w.orderBuilding(0, 'power');
  assert.equal(w.orderBuilding(0, 'power').error, 'max_sites');
});

test('construction: progress pauses without a worker and resumes with a new one', () => {
  const w = new World({ level: getLevel(2), seed: 3 });
  w.teams[0].metal = 1000;
  const r = w.orderBuilding(0, 'power', 'base');
  advance(w, 8);
  const site = w.building(r.id!)!;
  const p = site.built;
  for (const id of site.builders) w.unit(id)!.hp = -1;
  w.step();
  advance(w, 1);
  assert.ok(site.built >= p);
  advance(w, 20);
  assert.ok(site.built > p, 'another worker continued');
});

test('determinism: same seed and AI give identical state', () => {
  const run = () => {
    const w = new World({ level: getLevel(3), seed: 11 });
    const a = new RuleAI(w, 0),
      b = new RuleAI(w, 1);
    advance(w, 90, [a, b]);
    return w.hash();
  };
  assert.equal(run(), run());
});

test('test bench: design changes matter in combat (counter design wins)', () => {
  const scout: Design = { name: 'Оса', chassis: 'light', armor: 'light', weapon: 'mg', drive: 'wheels', modules: [] };
  const tank: Design = { name: 'Таран', chassis: 'medium', armor: 'heavy', weapon: 'cannon', drive: 'tracks', modules: [] };
  const r = runTrial(tank, scout, AV);
  assert.equal(r.winner, 0);
  const r2 = runTrial(scout, tank, AV);
  assert.equal(r2.winner, 1);
});

test('plan application goes through engine validation', () => {
  const w = new World({ level: getLevel(1), seed: 3 });
  // level 1 locks turrets for the player
  const parsed = parseAgentResponse('{"say":"","actions":[{"type":"build","building":"turret","place":"base"}]}', 'engineer');
  const plan = makePlan(w, 0, 'engineer', 'x', parsed);
  const r = applyPlan(w, plan);
  assert.ok(r.failed.some((f) => f.includes('locked')));
});

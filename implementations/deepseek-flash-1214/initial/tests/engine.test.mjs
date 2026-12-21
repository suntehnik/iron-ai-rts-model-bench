// Fast deterministic checks for data, agents, terrain, economy and combat rules.
import assert from 'node:assert/strict';
import { Game } from '../src/engine.js';
import { computeStats } from '../src/stats.js';
import { getLevel, BUILDING_CATALOG } from '../src/data.js';
import { handleCommand, confirmDesign, parseBatchCount, normText } from '../src/interpreter.js';
import { generateTerrain, findPath, losClear, W, H, T_FOREST, T_ROCK, T_SWAMP } from '../src/mapgen.js';

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name); throw e; } }
function tick(game, seconds) { const n = Math.round(seconds * 30); for (let i = 0; i < n && !game.over; i++) game.tick(1 / 30); }
const EXAMPLE_RU = 'Усиль лобовую броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть';
const EXAMPLE_EN = 'Reinforce the front armour and mount a long-range cannon. Speed can suffer, but do not raise the cost by more than a quarter';
const EXAMPLE_IT = "Rinforza l'armatura frontale e monta un cannone a lunga gittata. La velocità può calare, ma non aumentare il costo di oltre un quarto";

console.log('Catalog & deterministic stats');
test('catalog stats and constraints are coherent', () => {
  const base = computeStats({ chassis: 'light', armor: 'light', weapon: 'autocannon', drive: 'standard' }, { level: getLevel(1), teamId: 'player', hasLab: false });
  assert.equal(base.ok, true); assert.equal(base.stats.cost.metal, 70); assert.equal(base.stats.armor, 12); assert.equal(base.stats.dps, 16);
  const long = computeStats({ chassis: 'light', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' }, { level: getLevel(1), teamId: 'player', hasLab: false });
  assert.equal(long.ok, true); assert.equal(long.stats.cost.metal, 86); assert.ok(long.stats.range > base.stats.range); assert.ok(long.stats.speed < base.stats.speed);
  // Lab and power validation.
  const reactor = computeStats({ chassis: 'light', armor: 'reactive', weapon: 'railgun', drive: 'forced' }, { level: getLevel(6), teamId: 'player', hasLab: false });
  assert.equal(reactor.ok, false); assert.ok(reactor.errors.some((e) => e.code === 'lab_required'));
  const underpowered = computeStats({ chassis: 'medium', armor: 'reinforced', weapon: 'railgun', drive: 'standard' }, { level: getLevel(6), teamId: 'player', hasLab: true });
  assert.equal(underpowered.ok, false); assert.ok(underpowered.errors.some((e) => e.code === 'power_short'));
  const heavy = computeStats({ chassis: 'heavy', armor: 'reinforced', weapon: 'railgun', drive: 'forced' }, { level: getLevel(6), teamId: 'player', hasLab: true });
  assert.equal(heavy.ok, true); assert.ok(heavy.stats.armor > 40); assert.ok(heavy.stats.speed < long.stats.speed);
});

console.log('Offline agent (RU / EN / IT)');
test('example command works in three languages and respects the +25% cap', () => {
  for (const [lang, text] of [['ru', EXAMPLE_RU], ['en', EXAMPLE_EN], ['it', EXAMPLE_IT]]) {
    const g = new Game(1);
    const r = handleCommand(g, text, { lang });
    assert.equal(r.kind, 'design', lang); assert.ok(r.pending, lang);
    assert.deepEqual(r.action.config, { chassis: 'light', armor: 'reinforced', weapon: 'long_cannon', drive: 'standard' });
    const p = r.pending.preview;
    assert.equal(p.cost.metal, 86); assert.ok(p.cost.metal <= p.baseline.cost.metal * 1.25);
    assert.ok(p.stats.armor > p.baseline.armor && p.stats.speed < p.baseline.speed);
    assert.equal(g.teams.player.queue.length, 0, 'must wait for confirmation');
    const c = confirmDesign(g, r.pending, lang);
    assert.equal(c.ok, true); assert.equal(g.teams.player.queue.length, 1);
    assert.equal(Math.round(g.teams.player.resources.metal), 480 - 86);
  }
});
test('agent resolves conflicting wishes with a valid compromise', () => {
  const g = new Game(1);
  const r = handleCommand(g, 'Усиль броню и поставь дальнобойную пушку, сохрани скорость, не дороже 85 металла', { lang: 'ru' });
  assert.ok(r.pending); const p = r.pending.preview;
  assert.ok(p.cost.metal <= 85, 'budget respected'); assert.ok(p.stats.speed >= p.baseline.speed - 0.01, 'speed kept');
  assert.equal(r.action.config.weapon, 'long_cannon');
  assert.ok(/компромисс|не поместилось/i.test(r.reply));
  const g2 = new Game(1);
  const blocked = handleCommand(g2, 'Поставь реактивную броню и рельсотрон', { lang: 'ru' });
  assert.ok(blocked.pending && blocked.pending.preview.ok); assert.equal(blocked.action.config.armor, 'reinforced'); assert.match(blocked.reply, /лаборатор|уровень 6/i);
  const g3 = new Game(6); // has Lab? no, needs built lab
  const noLab = handleCommand(g3, 'Поставь реактивную броню и рельсотрон', { lang: 'ru' });
  assert.match(noLab.reply, /лаборатор/i);
});
test('counts, launch-only and unaffordable drafts', () => {
  assert.equal(parseBatchCount('Собери партию из 3 роботов', 1), 3);
  assert.equal(parseBatchCount('add 2 units', 1), 2);
  assert.equal(parseBatchCount('produci 5 robot', 1), 5);
  assert.equal(parseBatchCount('усиль броню', 2), 2);
  const g = new Game(1);
  const r = handleCommand(g, 'Собери партию из 3 роботов', { lang: 'ru', batchCount: 1 });
  assert.equal(r.pending.preview.count, 3); assert.equal(r.pending.preview.totalCost.metal, 210);
  g.teams.player.resources.metal = 50;
  const poor = handleCommand(g, 'Собери партию из 3 роботов', { lang: 'ru' });
  assert.equal(poor.pending.preview.affordable, false); assert.match(poor.reply, /не хватает/i); assert.equal(confirmDesign(g, poor.pending, 'ru').ok, false);
});
test('tactical agent produces structured stance/focus actions', () => {
  const cases = [
    ['ru', 'Дальнобойная атака, держим дистанцию', 'ranged', null],
    ['en', 'Ranged attack, keep our distance', 'ranged', null],
    ['it', 'Attacco a distanza, manteniamo le distanze', 'ranged', null],
    ['ru', 'Держим оборону у базы', 'defend', null],
    ['ru', 'Отступить и ремонт', 'retreat', null],
    ['ru', 'Атакуй добытчиков', 'hunt', 'gatherers'],
    ['en', 'Hunt enemy gatherers', 'hunt', 'gatherers'],
    ['it', 'Caccia gli estrattori', 'hunt', 'gatherers'],
    ['ru', 'Сосредоточь огонь на штабе', 'advance', 'hq'],
    ['ru', 'Наступай', 'advance', null],
  ];
  for (const [lang, text, stance, focus] of cases) {
    const g = new Game(1); const r = handleCommand(g, text, { lang });
    assert.equal(r.kind, 'tactic', `${lang} ${text}`); assert.equal(g.teams.player.stance, stance, text); assert.equal(g.teams.player.focus || null, focus, text);
    assert.equal(r.action.type, 'tactic');
  }
});
test('build, hire, reserve and cancel commands', () => {
  const g = new Game(2); g._updateAI = () => {};
  const r = handleCommand(g, 'Построй турель у базы', { lang: 'ru' });
  assert.equal(r.applied, true); const b = g.buildings.find((x) => x.team === 'player' && x.type === 'turret' && !x.built);
  assert.ok(b); assert.equal(b.x, 30); assert.equal(b.y, 21, 'turret is placed on the front pad'); assert.equal(b.workers.length, 1);
  const c = handleCommand(g, 'Отмени стройку', { lang: 'ru' });
  assert.equal(c.applied, true); assert.equal(g.entity(b.id), undefined);
  assert.ok(g.teams.player.resources.metal > 480 - 120 + 89, '75% refunded');
  const h = handleCommand(g, 'Найми добытчика', { lang: 'ru' }); assert.equal(h.applied, true);
  assert.equal(g.units.filter((u) => u.team === 'player' && u.role === 'gatherer').length, 4);
  const g4 = new Game(4); const res = handleCommand(g4, 'Резерв кристаллов 60', { lang: 'ru' });
  assert.equal(res.applied, true); assert.equal(g4.teams.player.crystalReserve, 60);
  const g1 = new Game(1); assert.equal(handleCommand(g1, 'Построй турель', { lang: 'ru' }).applied, false);
});

console.log('Terrain, navigation and fog');
test('seeded maps connect HQs and all deposits with traversable corridors', () => {
  for (let lv = 1; lv <= 13; lv++) {
    const g = new Game(lv);
    for (const n of g.nodes) {
      assert.ok(g.grid[(n.y | 0) * W + (n.x | 0)] !== T_FOREST && g.grid[(n.y | 0) * W + (n.x | 0)] !== T_ROCK, `node passable L${lv}`);
    }
    const path = findPath(g.grid, g.blocked, 38, 30, 86, 30, true);
    assert.ok(path && path.length > 5, `path exists on L${lv}`);
    const seen = new Uint8Array(W * H); const q = [30 * W + 16]; seen[q[0]] = 1;
    for (let h = 0; h < q.length; h++) { const c = q[h], x = c % W, y = (c / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const ni = ny * W + nx; if (seen[ni] || g.grid[ni] === T_FOREST || g.grid[ni] === T_ROCK) continue; seen[ni] = 1; q.push(ni); } }
    for (const n of g.nodes) assert.equal(seen[(n.y | 0) * W + (n.x | 0)], 1, `BFS node L${lv}`);
    assert.equal(seen[30 * W + 86], 1, `BFS enemy HQ L${lv}`);
  }
  // levels 5, 6, 7 have a real wall with a gate
  for (const lv of [5, 6, 7]) { const t = generateTerrain(getLevel(lv)); assert.equal(t.gate.hasWall, true); assert.equal(t.gate.gateX, 61); }
  // endless maps differ by seed and level 11 gets the second factory
  assert.notDeepEqual(generateTerrain(getLevel(8)).grid, generateTerrain(getLevel(9)).grid);
  const g11 = new Game(11); assert.equal(g11.buildings.filter((b) => b.team === 'enemy' && b.type === 'factory').length, 2);
  const g7 = new Game(7); assert.equal(g7.buildings.filter((b) => b.team === 'enemy' && b.type === 'factory').length, 1);
});
test('forest blocks line of sight while swamp does not', () => {
  const g = new Game(1);
  // Find a horizontal run of at least two forest cells and shoot straight through it.
  let run = null;
  for (let y = 0; y < H && !run; y++) for (let x = 1; x < W - 2; x++) {
    if (g.grid[y * W + x] === T_FOREST && g.grid[y * W + x + 1] === T_FOREST) { run = { y, a: x, b: x + 1 }; break; }
  }
  assert.ok(run, 'level 1 has multi-cell forest clusters');
  assert.equal(losClear(g.grid, run.a - 0.4, run.y + 0.5, run.b + 1.4, run.y + 0.5), false, 'forest blocks direct line of sight');
  // Swamp is transparent to sight even across three wet cells.
  let wet = null;
  for (let y = 1; y < H - 1 && !wet; y++) for (let x = 1; x < W - 2; x++) {
    if (g.grid[y * W + x - 1] === T_SWAMP && g.grid[y * W + x] === T_SWAMP && g.grid[y * W + x + 1] === T_SWAMP) { wet = { x, y }; break; }
  }
  assert.ok(wet, 'level 1 has a swamp patch');
  assert.equal(losClear(g.grid, wet.x - 0.6, wet.y + 0.5, wet.x + 1.6, wet.y + 0.5), true, 'swamp does not block LOS');
  // fog visibility arrays exist and are bounded
  const team = g.teams.player; let vis = 0, unseen = 0; for (let i = 0; i < team.vis.length; i++) { if (team.vis[i] === 2) vis++; else if (team.vis[i] === 0) unseen++; }
  assert.ok(vis > 50); assert.ok(unseen > 50);
  assert.equal(g.fogDisabled, false);
});

console.log('Economy, production, construction, combat');
test('gatherers mine, machine shop refills components and stops at buffer', () => {
  const g = new Game(1); g._updateAI = () => {};
  tick(g, 25);
  const p = g.teams.player;
  assert.ok(p.stats.metalMined > 30, 'gatherers deliver metal: ' + p.stats.metalMined.toFixed(1));
  assert.ok(p.resources.comp >= 140, 'components refilled near buffer: ' + p.resources.comp.toFixed(1));
  assert.ok(p.resources.comp <= 151.5, 'machine shop stops at buffer: ' + p.resources.comp.toFixed(1));
  assert.equal(p.stats.unitsBuilt, 0);
});
test('confirmed batch is paid, produced and old units keep their loadout', () => {
  const g = new Game(1); g._updateAI = () => {};
  g.units = g.units.filter((u) => u.team === 'player'); // avoid combat losses in this isolated check
  // forge an allied HQ for the win condition check? enemy HQ is still present, so no game over.
  const old = g.units.filter((u) => u.team === 'player' && u.role === 'combat').map((u) => ({ ...u.config }));
  const r = handleCommand(g, 'Усиль броню и поставь дальнобойную пушку', { lang: 'ru' });
  assert.equal(confirmDesign(g, r.pending, 'ru').ok, true);
  assert.equal(Math.round(g.teams.player.resources.metal), 480 - 86);
  let guard = 0; while (g.teams.player.queue.length && guard++ < 30 * 20) g.tick(1 / 30);
  const built = g.units.filter((u) => u.team === 'player' && u.role === 'combat');
  assert.equal(built.length, old.length + 1);
  assert.deepEqual(built[0].config, old[0]); assert.deepEqual(built[1].config, old[1]);
  assert.equal(built[2].config.weapon, 'long_cannon'); assert.equal(built[2].config.armor, 'reinforced'); assert.equal(built[2].stats.range, 15);
});
test('two gatherers build 1.6x faster; worker death triggers reassignment; no gatherers -> free emergency gatherer', () => {
  const g = new Game(2); g._updateAI = () => {}; const team = g.teams.player;
  team.resources.metal = 3000; team.resources.comp = 1500;
  // Remove enemies so building sites are safe.
  g.units = g.units.filter((u) => u.team === 'player');
  const one = g.orderBuild('player', 'generator', { workers: 1 }); assert.equal(one.ok, true);
  const two = g.orderBuild('player', 'generator', { workers: 2 }); assert.equal(two.ok, true);
  // Turret limit: 3rd construction is rejected.
  assert.equal(g.orderBuild('player', 'turret', {}).error, 'too_many_builds');
  // Wait until both crews are at their sites, then compare one second of work.
  let guard = 0; while ((!one.building._crew || two.building._crew < 2) && guard++ < 30 * 8) g.tick(1 / 30);
  const p1 = g.entity(one.building.id), p2 = g.entity(two.building.id);
  assert.equal(p1._crew, 1); assert.equal(p2._crew, 2);
  const a1 = p1.buildProgress, a2 = p2.buildProgress;
  tick(g, 1.0);
  const d1 = p1.buildProgress - a1, d2 = p2.buildProgress - a2;
  assert.ok(d2 > d1 * 1.4, `double crew works ~1.6x faster: ${d2.toFixed(3)} vs ${d1.toFixed(3)}`);
  // kill a builder: site keeps progress and gets a substitute
  const w = g.entity(two.building.workers[0]);
  const before = two.building.buildProgress;
  g._killEntity(w, { team: 'enemy' }); tick(g, 0.7);
  assert.ok(two.building.workers.length >= 1 && !two.building.workers.includes(w.id));
  assert.ok(two.building.buildProgress >= before - 0.01);
  tick(g, 9.0);
  assert.equal(g.entity(one.building.id)?.built, true); assert.equal(g.entity(two.building.id)?.built, true);
  // emergency gatherer
  for (const u of g.units.filter((u) => u.team === 'player' && u.role === 'gatherer')) g._killEntity(u, { team: 'enemy' });
  tick(g, 3.4);
  assert.equal(g.units.filter((u) => u.team === 'player' && u.role === 'gatherer').length, 1);
});
test('power overload slows the factory and artillery fires indirectly', () => {
  const g = new Game(6); g._updateAI = () => {}; g.units = g.units.filter((u) => u.team === 'player'); const team = g.teams.player;
  team.resources.metal = 5000; team.resources.comp = 5000; team.resources.crystal = 1000;
  // Replace enemy base with just an HQ + far target; add a lab and artillery for the player.
  for (const b of [...g.buildings]) if (b.team === 'enemy' && b.type !== 'hq') g._removeBuilding(b);
  g.teams.enemy.queue = [];
  g.addBuilding('player', 'lab', 12, 40, { built: true });
  // Put player artillery near front (pad position) and an enemy target inside range.
  g.addBuilding('player', 'artillery', 41, 30, { built: true });
  const enemyUnit = g.spawnUnit('enemy', { chassis: 'light', armor: 'light', weapon: 'autocannon', drive: 'standard' }, 60, 30, { silent: true });
  enemyUnit.vanguard = false; enemyUnit.garrison = true;
  // remove existing player combat units and prevent them from acting; give direct vision with a gatherer? canSeePoint via radar? add radar
  g.addBuilding('player', 'radar', 30, 21, { built: true });
  tick(g, 6.0);
  assert.ok(enemyUnit.hp < enemyUnit.maxHp, 'artillery damages spotted enemy');
  // Now check power efficiency math: add lots of consumers under a 150 kW grid.
  for (let i = 0; i < 6; i++) g.addBuilding('player', 'turret', 20 + i * 2, 35 + (i % 2), { built: true });
  g._computePower();
  assert.equal(team.power.overload, true); assert.ok(team.power.eff < 1 && team.power.eff >= 0.25);
});
test('combat ends the match at HQ destruction and win condition is reported', () => {
  const g = new Game(1);
  const ehq = g.hq('enemy'); g._dealDamage(ehq, 99999, { team: 'player', projectile: 'rail' });
  g._checkEnd(); assert.equal(g.over, true); assert.equal(g.winner, 'player');
  const g2 = new Game(1); g2._dealDamage(g2.hq('player'), 99999, { team: 'enemy', projectile: 'shell' }); g2._checkEnd();
  assert.equal(g2.over, true); assert.equal(g2.winner, 'enemy');
});
test('level modifiers match the campaign table', () => {
  assert.equal(getLevel(1).enemyIncome, 0.70); assert.deepEqual(getLevel(1).enemyChassis, ['light']); assert.equal(getLevel(1).garrison, 0);
  assert.equal(getLevel(2).enemyIncome, 0.85); assert.equal(getLevel(2).playerBuildings.includes('turret'), true);
  assert.equal(getLevel(3).playerBuildings.includes('repair'), true); assert.equal(getLevel(4).playerBuildings.includes('radar'), true); assert.equal(getLevel(4).enemyChassis.length, 3);
  assert.equal(getLevel(5).garrison, 2); assert.equal(getLevel(6).hqMul, 1.25); assert.equal(getLevel(6).enemyTier, 2); assert.equal(getLevel(7).enemyIncome, 1.15);
  assert.ok(getLevel(8).enemyIncome > 1.15); assert.ok(getLevel(9).enemyIncome > getLevel(8).enemyIncome);
  assert.equal(getLevel(10).enemySecondFactory, false); assert.equal(getLevel(11).enemySecondFactory, true); assert.equal(getLevel(11).endless, true);
  assert.ok(BUILDING_CATALOG.artillery.requiresLab);
});

console.log(`\n${passed} engine tests passed.`);

// Rule-based commander + engineer. Emits the same structured actions an LLM would,
// and sees only what its side has spotted.
import { applyActions } from './actions.js';
import { computeStats, validateDesign, designHash } from './design.js';
import { buildingsOf, unitsOf, designCtx } from './world.js';

const PATTERNS = {
  swarm: { chassis: 'light', drive: 'wheels', armor: 'light', weapon: 'mg', battery: 'small', cooling: 'basic', module: 'none' },
  rush: { chassis: 'light', drive: 'tracks', armor: 'standard', weapon: 'blade', battery: 'small', cooling: 'basic', module: 'none' },
  line: { chassis: 'medium', drive: 'tracks', armor: 'standard', weapon: 'cannon', battery: 'large', cooling: 'advanced', module: 'none' },
  skirmish: { chassis: 'medium', drive: 'wheels', armor: 'light', weapon: 'cannon', battery: 'small', cooling: 'advanced', module: 'none' },
  artillery: { chassis: 'heavy', drive: 'tracks', armor: 'heavy', weapon: 'mortar', battery: 'small', cooling: 'advanced', module: 'none' },
  rail: { chassis: 'heavy', drive: 'tracks', armor: 'reactive', weapon: 'railgun', battery: 'large', cooling: 'advanced', module: 'none' },
  plasma: { chassis: 'medium', drive: 'tracks', armor: 'heavy', weapon: 'plasma', battery: 'large', cooling: 'advanced', module: 'none' },
  scout: { chassis: 'light', drive: 'wheels', armor: 'light', weapon: 'mg', battery: 'small', cooling: 'basic', module: 'radar' },
};

function patternFor(st, side, name) {
  const ctx = designCtx(st, side);
  let d = { ...PATTERNS[name] };
  // Fit the pattern to what this side is allowed to build.
  if (ctx.allowedChassis && !ctx.allowedChassis.includes(d.chassis)) {
    const order = ['light', 'medium', 'heavy'].filter((c) => ctx.allowedChassis.includes(c));
    d.chassis = name === 'rush' || name === 'swarm' ? order[0] : order[order.length - 1];
  }
  if (!ctx.tier2) {
    if (d.weapon === 'railgun' || d.weapon === 'plasma') d.weapon = 'cannon';
    if (d.armor === 'reactive') d.armor = 'heavy';
  }
  if (!ctx.crystalsAvailable && d.chassis === 'heavy') d.chassis = 'medium';
  let guard = 0;
  while (validateDesign(d, ctx).length && guard++ < 6) {
    const e = validateDesign(d, ctx)[0];
    if (e.code === 'VOLUME' && d.chassis !== 'heavy') d.chassis = d.chassis === 'light' ? 'medium' : 'heavy';
    else if (e.code === 'POWER') d.battery = 'large';
    else if (e.code === 'STABILITY') d.drive = 'tracks';
    else if (e.code === 'VOLUME') { d.battery = 'small'; d.cooling = 'basic'; }
    else if (e.code === 'CHASSIS_LOCKED') d.chassis = ctx.allowedChassis[0];
    else break;
  }
  return d;
}

export function chooseDesign(st, side) {
  const s = st.sides[side];
  const seen = [...s.intel.seen.values()];
  let wsum = 0, range = 0;
  for (const e of seen) {
    const w = e.last || 1;
    const rng = { blade: 2.2, mg: 7.5, cannon: 12, mortar: 16, plasma: 9, railgun: 20 }[e.design.weapon] || 8;
    range += rng * w; wsum += w;
  }
  const avgRange = wsum ? range / wsum : 8;
  const ctx = designCtx(st, side);
  const names = ['line', 'swarm', 'rush', 'skirmish'];
  if (ctx.tier2 && s.metal > 400 && s.crystals >= 25) names.push('rail', 'plasma');
  if (ctx.crystalsAvailable && s.crystals >= 20) names.push('artillery');
  // Score every candidate: observed kill/loss ratio, unknown designs count as neutral,
  // plus a counter bonus against what has been spotted.
  let best = null, bs = -Infinity;
  for (let i = 0; i < names.length; i++) {
    const d = patternFor(st, side, names[i]);
    const h = designHash(d);
    const stt = computeStats(d);
    if (validateDesign(d, ctx).length) continue;
    const rec = s.modelRecord && s.modelRecord.get(h);
    let score = rec ? (rec.k + 1) / (rec.l + 1) : 1.0;
    if (wsum === 0) score += i === 0 ? 0.3 : 0;
    else if (avgRange >= 11) score += names[i] === 'rush' || names[i] === 'skirmish' ? 0.35 : 0;
    else if (avgRange <= 3) score += names[i] === 'line' || names[i] === 'artillery' ? 0.35 : 0;
    score += ((s.aiTick + i) % names.length) * 0.02; // slow rotation so designs keep changing
    if (s.metal < stt.cost.metal * 2) score -= 0.5;
    if (score > bs) { bs = score; best = d; }
  }
  return best || patternFor(st, side, 'swarm');
}

export function runRuleAI(st, side) {
  const s = st.sides[side];
  s.aiTick++;
  const lvl = st.level;
  const actions = [];
  const enemySide = side === 1;
  const unlocked = enemySide ? ['turret', 'dock', 'radar', 'outpost', 'lab', 'artillery', 'factory', 'powerplant'] : st.modifiers.playerUnlocks;
  const lvlIdx = st.levelIndex;
  const count = (t) => buildingsOf(st, side, t).length;
  const workers = unitsOf(st, side, 'worker').length;
  const hq = buildingsOf(st, side, 'hq')[0];
  const queuedWorkers = hq ? hq.queue.filter((q) => q.kind === 'worker').length : 0;
  const workerTarget = st.map.hasCrystals ? 7 : 6;

  // --- economy -------------------------------------------------------------
  if (workers + queuedWorkers < workerTarget && s.metal >= 50) actions.push({ type: 'build_worker' });
  if (s.power.ratio < 0.999 || s.power.supply - s.power.demand < 60) {
    if (count('powerplant') < 4 && s.metal >= 110) actions.push({ type: 'build_power' });
  }
  const factories = count('factory');
  const nextDesign = chooseDesign(st, side);
  const compTarget = Math.max(100 + 60 * factories, Math.round(computeStats(nextDesign).cost.components * 3));
  if (Math.abs(s.componentTarget - compTarget) > 30) actions.push({ type: 'set_component_target', value: compTarget });
  if (st.map.hasCrystals && s.crystalReserve < 60) actions.push({ type: 'set_crystal_reserve', value: 60 });

  // --- buildings (by level for the enemy, by unlock for the player) --------
  const canBuild = (t) => unlocked.includes(t) && s.metal >= 150;
  const sitesBusy = buildingsOf(st, side).filter((b) => !b.complete).length;
  const wantsBuilding = actions.some((a) => a.type === 'build_power' || a.type === 'build');
  if (sitesBusy < 2) {
    if (!wantsBuilding && canBuild('turret') && lvlIdx >= 2 && count('turret') < 2 + Math.floor(lvlIdx / 4) && s.components >= 40) {
      actions.push({ type: 'build', building: 'turret', site: lvlIdx >= 5 ? 'forward' : 'base' });
    } else if (!wantsBuilding && canBuild('dock') && lvlIdx >= 3 && count('dock') < 1 && s.metal >= 220) {
      actions.push({ type: 'build', building: 'dock', site: 'base' });
    } else if (!wantsBuilding && canBuild('outpost') && lvlIdx >= 5 && count('outpost') < 1 && s.metal >= 320) {
      actions.push({ type: 'build', building: 'outpost', site: 'forward' });
    } else if (!wantsBuilding && canBuild('lab') && lvlIdx >= 6 && count('lab') < 1 && s.crystals >= 40 && s.components >= 80) {
      actions.push({ type: 'build', building: 'lab', site: 'base' });
    } else if (!wantsBuilding && canBuild('radar') && lvlIdx >= 4 && count('radar') < 1 && s.crystals >= 20 && s.metal >= 300) {
      actions.push({ type: 'build', building: 'radar', site: 'base' });
    } else if (!wantsBuilding && canBuild('factory') && lvlIdx >= 2 && factories < 2 && s.metal >= 520) {
      actions.push({ type: 'build', building: 'factory', site: 'base' });
    }
  }
  const wantsBuilding2 = actions.some((a) => a.type === 'build_power' || a.type === 'build');

  // --- army ----------------------------------------------------------------
  const design = nextDesign;
  const stats = computeStats(design);
  const queueTotal = buildingsOf(st, side, 'factory').reduce((n, b) => n + b.queue.length, 0);
  const bots = unitsOf(st, side, 'bot').filter((u) => !u.garrison).length;
  const afford = Math.max(0, Math.min(5, Math.floor(s.metal / Math.max(1, stats.cost.metal)),
    stats.cost.components ? Math.floor(s.components / stats.cost.components) : 5,
    stats.cost.crystals ? Math.floor(s.crystals / stats.cost.crystals) : 5));
  // Keep metal for planned buildings; the batch is sized by what is left.
  const reserve = actions.reduce((sum, a) => sum + (a.type === 'build' || a.type === 'build_power' ? 180 : a.type === 'build_worker' ? 50 : 0), 0);
  const spare = s.metal - reserve;
  const affordAfterReserve = Math.max(0, Math.min(5, Math.floor(spare / Math.max(1, stats.cost.metal)),
    stats.cost.components ? Math.floor((s.components - (reserve ? 40 : 0)) / stats.cost.components) : 5));
  if (queueTotal < 3 && affordAfterReserve >= 1) {
    actions.push({ type: 'design', changes: design });
    actions.push({ type: 'build_design', count: Math.min(affordAfterReserve, bots < 2 ? 2 : 5) });
  }

  // --- tactics -------------------------------------------------------------
  const doctrine = enemySide ? st.modifiers.doctrine : 'balanced';
  const seen = [...s.intel.seen.values()];
  const enemyRanged = seen.some((e) => ['cannon', 'mortar', 'railgun', 'plasma'].includes(e.design.weapon));
  const t = {};
  // Attack only with a comfortable margin; a stalemate breaker keeps matches finite.
  const seenEnemy = s.intel.visibleArmy;
  const sinceContact = st.time - s.intel.lastContact;
  const marginOk = seenEnemy === 0 || sinceContact > 40 ? bots >= 10 : bots >= seenEnemy + 4;
  const stalemate = bots >= 14 || (bots >= 8 && st.time - (s.lastAttackAt || 0) > 150);
  let attackAt;
  if (doctrine === 'aggressive') attackAt = bots >= 6;
  else if (doctrine === 'defensive') attackAt = bots >= 12 && marginOk;
  else attackAt = marginOk && bots >= 10;
  if (stalemate) attackAt = true;
  const stance = attackAt ? 'attack' : 'defend';
  if (stance === 'attack') s.lastAttackAt = st.time;
  if (doctrine === 'aggressive') { t.stance = stance; t.groupSize = 4; t.retreatAt = 0.25; }
  else if (doctrine === 'defensive') { t.stance = stance; t.groupSize = 6; t.retreatAt = 0.45; }
  else { t.stance = stance; t.groupSize = 5; t.retreatAt = 0.35; }
  // React to a raid on the base.
  const hqB = buildingsOf(st, side, 'hq')[0];
  if (hqB && s.intel.visibleArmy >= 3 && st.time - s.intel.lastContact < 5) {
    let near = 0;
    for (const u of st.units) if (!u.dead && u.side !== side && u.kind === 'bot' && u.visibleTo[side] && Math.hypot(u.x - hqB.cx, u.y - hqB.cy) < 22) near++;
    if (near >= 3) { t.stance = 'defend'; t.range = 'close'; }
  }
  t.range = enemyRanged ? 'close' : (stats.range >= 10 ? 'long' : 'medium');
  t.priority = 'nearest';
  if (doctrine === 'aggressive' && bots >= 8 && s.aiTick % 3 === 0) { t.stance = 'harass'; t.priority = 'workers'; }
  if (seen.length && st.sides[1 - side].intel && bots >= 10 && s.aiTick % 4 === 0) t.priority = 'buildings';
  actions.push({ type: 'tactics', ...t });

  const results = applyActions(st, side, actions, { autoConfirm: true });
  s.lastAIResults = results;
  return results;
}

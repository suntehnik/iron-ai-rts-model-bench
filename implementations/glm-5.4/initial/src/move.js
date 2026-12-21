// Movement: direct/flow/A* navigation, stuck recovery and unit separation.
import { lineClear, passable, astar, flowField, flowStep, idx } from './grid.js';
import { clamp } from './util.js';

export function stopUnit(u) {
  u.direct = null; u.path = null; u.pathIdx = 0; u.flow = null; u.goal = null; u.pathPending = false;
}

export function requestPath(st, u, tx, ty) {
  u.pathPending = true;
  st.pathQueue.push({ unitId: u.id, tx, ty });
}

export function getFlow(st, key, cls) {
  const ck = key + ':' + cls;
  let f = st.flows.get(ck);
  if (!f) {
    const goal = st.goals.get(key);
    if (!goal) return null;
    f = flowField(st.grid, goal.x, goal.y, cls, cls >= 3 ? 2.5 : 2);
    st.flows.set(ck, f);
  }
  return f;
}

/** Command a unit to walk to (tx,ty). key = common-goal key for flow fields (optional). */
export function goTo(st, u, tx, ty, key) {
  const g = st.grid;
  const cls = u.stats.clearance;
  const d = Math.hypot(tx - u.x, ty - u.y);
  if (d < 0.5) { stopUnit(u); return; }
  if (lineClear(g, u.x, u.y, tx, ty, cls)) { u.direct = { x: tx, y: ty }; u.path = null; u.flow = null; u.goal = { x: tx, y: ty, key }; return; }
  if (key) {
    if (u.flow !== key || !u.goal) { u.flow = key; u.direct = null; u.path = null; }
    u.goal = { x: tx, y: ty, key };
    return;
  }
  u.goal = { x: tx, y: ty, key: null };
  if (!u.path && !u.pathPending) requestPath(st, u, tx, ty);
}

/** Process queued A* requests (budgeted per tick). */
export function processPathQueue(st, budget) {
  let n = 0;
  while (st.pathQueue.length && n < budget) {
    const req = st.pathQueue.shift();
    const u = st.unitIndex.get(req.unitId);
    if (!u || u.dead || !u.goal) continue;
    const cls = u.stats.clearance;
    const path = astar(st.grid, u.x, u.y, req.tx, req.ty, { cls, swampMult: cls >= 3 ? 2.5 : 2 });
    u.pathPending = false;
    if (path && path.length) { u.path = path; u.pathIdx = 0; u.flow = null; }
    else { u.path = null; u.waitUntil = st.time + 1.5; }
    n++;
  }
}

function terrainMult(st, u) {
  const g = st.grid;
  const t = g.cells[idx(g, clamp(Math.floor(u.x), 0, g.w - 1), clamp(Math.floor(u.y), 0, g.h - 1))];
  return t === 3 ? u.stats.swampMult : 1;
}

export function moveUnit(st, u, dt) {
  if (st.time < u.waitUntil) return;
  let wp = u.direct;
  if (!wp && u.path && u.pathIdx < u.path.length) wp = u.path[u.pathIdx];
  if (!wp && u.flow) {
    const f = getFlow(st, u.flow, u.stats.clearance);
    const step = f ? flowStep(st.grid, f, u.x, u.y, u.stats.clearance) : null;
    if (step) { u.direct = step; wp = step; }
    else if (u.goal && !u.pathPending) { u.flow = null; requestPath(st, u, u.goal.x, u.goal.y); }
  }
  if (!wp) return;
  const dx = wp.x - u.x, dy = wp.y - u.y;
  const d = Math.hypot(dx, dy);
  const stepLen = u.stats.speed * terrainMult(st, u) * (u.backing ? 0.6 : 1) * dt;
  if (d <= Math.max(0.2, stepLen)) {
    u.x = wp.x; u.y = wp.y;
    if (u.direct === wp) u.direct = null;
    else { u.pathIdx++; if (u.pathIdx >= u.path.length) { u.path = null; } }
    if (!u.direct && !u.path && !u.flow) { if (u.goal && Math.hypot(u.goal.x - u.x, u.goal.y - u.y) < 0.6) u.goal = null; }
    return;
  }
  u.x += (dx / d) * stepLen;
  u.y += (dy / d) * stepLen;
  u.face = Math.atan2(dy, dx);
}

/** Stuck detection: compare position every checkEvery ticks. */
export function checkStuck(st, u, checkEvery) {
  if (st.tick % checkEvery !== u.thinkOffset) return;
  const moved = Math.hypot(u.x - u.lastX, u.y - u.lastY);
  u.lastX = u.x; u.lastY = u.y;
  const wantsMove = u.direct || u.path || (u.flow && u.goal);
  if (wantsMove && moved < 0.35 && st.time >= u.waitUntil) {
    u.stuckTicks++;
    if (u.stuckTicks === 1) { u.path = null; u.direct = null; }
    else if (u.stuckTicks === 2 && u.goal) { u.flow = null; u.path = null; if (!u.pathPending) requestPath(st, u, u.goal.x + (u.id % 3) - 1, u.goal.y + (u.id % 5) - 2); }
    else if (u.stuckTicks >= 4) { u.stuckTicks = 0; u.waitUntil = st.time + 1.5; }
  } else u.stuckTicks = 0;
}

/** Soft separation between units so squads do not stack. */
export function separate(st) {
  const cell = 1.6;
  const buckets = new Map();
  const g = st.grid;
  for (const u of st.units) {
    if (u.dead) continue;
    const k = Math.floor(u.x / cell) * 1000 + Math.floor(u.y / cell);
    let arr = buckets.get(k);
    if (!arr) { arr = []; buckets.set(k, arr); }
    arr.push(u);
  }
  const minD = 0.85;
  for (const u of st.units) {
    if (u.dead) continue;
    const bx = Math.floor(u.x / cell), by = Math.floor(u.y / cell);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const arr = buckets.get((bx + i) * 1000 + (by + j));
      if (!arr) continue;
      for (const v of arr) {
        if (v.id <= u.id) continue;
        const dx = v.x - u.x, dy = v.y - u.y;
        const d = Math.hypot(dx, dy);
        if (d >= minD || d < 1e-4) continue;
        const push = (minD - d) / 2;
        const nx = (dx / d) * push, ny = (dy / d) * push;
        if (passable(g, Math.floor(u.x - nx), Math.floor(u.y - ny), 1)) { u.x -= nx; u.y -= ny; }
        if (passable(g, Math.floor(v.x + nx), Math.floor(v.y + ny), 1)) { v.x += nx; v.y += ny; }
      }
    }
  }
}

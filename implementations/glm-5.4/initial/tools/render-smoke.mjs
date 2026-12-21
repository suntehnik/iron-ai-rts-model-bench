// Smoke test: runs the renderer with a stub 2D context (no browser available in CI).
import { createGame, spawnUnit } from '../src/world.js';
import { step } from '../src/sim.js';
import { Renderer, drawRobot, drawAgentPortrait, drawWorker, drawBuildingPillar } from '../src/render.js';
import { WEAPONS, ARMORS, CHASSIS } from '../src/catalog.js';

const calls = { n: 0 };
const makeCtx = () => new Proxy({}, {
  get(target, prop) {
    if (prop === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (prop === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    if (prop in target) return target[prop];
    return (...args) => { calls.n++; for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`non-finite arg in ${String(prop)}: ${args}`); };
  },
  set(target, prop, v) { target[prop] = v; return true; },
});
const makeCanvas = (w = 1280, h = 720) => ({ width: w, height: h, clientWidth: w, clientHeight: h, getContext: () => makeCtx() });
globalThis.document = { createElement: () => makeCanvas(64, 32) };

const st = createGame({ levelIndex: 6, seed: 11, mode: 'spectate', playerRuleAI: true });
for (let i = 0; i < 20 * 90; i++) step(st);
// add one of each robot variant and each building type near the camera
const designs = [];
for (const w of Object.keys(WEAPONS)) for (const a of Object.keys(ARMORS)) designs.push({ chassis: w === 'mortar' || w === 'railgun' ? 'heavy' : 'medium', drive: 'tracks', armor: a, weapon: w, battery: 'large', cooling: 'advanced', module: w === 'railgun' ? 'radar' : 'none' });
designs.forEach((d, i) => { spawnUnit(st, 0, 'bot', 14 + (i % 6), 36 + Math.floor(i / 6) * 1.2, { design: d }); spawnUnit(st, 1, 'bot', 20 + (i % 6), 40 + Math.floor(i / 6) * 1.2, { design: d }); });
for (const ch of Object.keys(CHASSIS)) spawnUnit(st, 0, 'bot', 18, 34, { design: { ...designs[0], chassis: ch, weapon: 'mg', armor: 'light' } });
st.wrecks.push({ id: 1, x: 15, y: 33, amount: 20, type: 'metal' });
const r = new Renderer(makeCanvas());
r.resize();
r.camera.x = 20; r.camera.y = 36; r.camera.zoom = 1.4;
for (const view of [{ side: 0, fog: true, selectedId: st.units[0].id }, { side: 1, fog: false }]) r.draw(st, view);
r.drawMinimap(makeCanvas(200, 120), st, { side: 0, fog: true });
drawAgentPortrait(makeCtx(), 120, 120, 1.2);
drawWorker(makeCtx(), 10, 10, 0, { type: 'crystal', amount: 10 }, 2);
const b = st.buildings.find((x) => x.type === 'hq');
drawBuildingPillar(makeCtx(), { ...b, type: 'lab', complete: false, progress: 0.4 }, b.x, b.y, 0, 0, 1);
console.log(`render smoke ok: ${calls.n} draw calls, ${st.units.length} units, ${st.buildings.length} buildings, winner=${st.winner}`);

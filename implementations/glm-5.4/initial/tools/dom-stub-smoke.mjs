// Smoke test for the DOM layer with a minimal fake document (no browser in CI).
import { readFileSync } from 'node:fs';
import { createGame, spawnUnit } from '../src/world.js';
import { step } from '../src/sim.js';
import { applyActions } from '../src/actions.js';
import { AIBudget } from '../src/agents.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
const makeCtx = () => new Proxy({}, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => { t[p] = v; return true; } });
class El {
  constructor(tag, id) {
    this.tagName = tag.toUpperCase(); this.id = id; this.children = []; this.dataset = {}; this.style = {}; this.listeners = {}; this._html = ''; this.value = ''; this.textContent = '';
    this.classList = { list: new Set(), add: (...c) => c.forEach((x) => this.classList.list.add(x)), remove: (...c) => c.forEach((x) => this.classList.list.delete(x)), toggle: (c, v) => (v ? this.classList.list.add(c) : this.classList.list.delete(c)), contains: (c) => this.classList.list.has(c) };
    this.parentElement = { classList: this.classList };
  }
  addEventListener(n, f) { (this.listeners[n] ||= []).push(f); }
  fire(n, ev) { for (const f of this.listeners[n] || []) f(ev || { preventDefault() {}, target: this }); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { this._html = v; this.parsed = v; } get innerHTML() { return this._html; }
  querySelectorAll(sel) { const out = []; const walk = (e) => { for (const c of e.children) { if (sel === '[data-tac]' && c.dataset.tac) out.push(c); if (sel === '[data-cancel]' && c.dataset.cancel) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector() { return null; }
  getContext() { return makeCtx(); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 120 }; }
  setPointerCapture() {}
  focus() {}
}
const byId = new Map();
for (const id of ids) byId.set(id, new El('div', id));
const tabs = ['model', 'tactics', 'production'].map((t) => { const e = new El('button'); e.dataset.tab = t; return e; });
globalThis.document = {
  getElementById: (id) => byId.get(id) || null,
  createElement: (tag) => new El(tag),
  querySelectorAll: (sel) => (sel === '.tab' ? tabs : []),
  documentElement: { lang: '' },
};
globalThis.window = { addEventListener() {}, devicePixelRatio: 1 };
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { UI } = await import('../src/ui.js');
const calls = [];
const ui = new UI({ lang: 'ru', on: Object.fromEntries(['start', 'instruction', 'confirm', 'copy', 'tactics', 'quickTactics', 'build', 'worker', 'componentTarget', 'crystalReserve', 'clearQueue', 'cancelSite', 'pause', 'speed', 'menu', 'next', 'replay', 'language', 'minimap', 'mic'].map((k) => [k, (...a) => calls.push(k)])) });
const progress = { unlocked: 3, wins: { 1: 2 } };
ui.buildStartScreen(progress, { mode: 'campaign', levelIndex: 2 });
ui.showStart(progress, { mode: 'campaign', levelIndex: 2 });
byId.get('btn-start').fire('click');
byId.get('s-language').value = 'en'; byId.get('s-language').fire('change');
ui.showGame(); ui.showTab('tactics'); ui.showTab('production');
ui.setListening(true); ui.setWave(1);
const st = createGame({ levelIndex: 4, seed: 3 });
for (let i = 0; i < 400; i++) step(st);
applyActions(st, 0, [{ type: 'design', changes: { armor: 'heavy', weapon: 'cannon' } }]);
const u = spawnUnit(st, 0, 'bot', 14, 36, { design: st.sides[0].design });
const budget = new AIBudget();
ui.update(st, { side: 0, fog: true, selectedId: u.id }, budget, 'local');
ui.update(st, { side: 0, fog: true, selectedId: null }, budget, 'local');
ui.bubble('Усиляю броню', applyActions(st, 0, [{ type: 'build_design', count: 5 }]));
ui.toast('test');
st.result = { winner: 0 }; st.winner = 0;
ui.showResult(st, progress, true);
for (const id of ['btn-confirm', 'btn-copy', 'btn-send', 'btn-mic', 'btn-worker', 'btn-clear-queue', 'btn-retreat', 'btn-hold', 'btn-attack', 'btn-pause', 'btn-speed', 'btn-help', 'btn-menu', 'btn-next', 'btn-replay', 'btn-tomenu', 'inp-ct', 'inp-cr', 'minimap']) byId.get(id).fire('click');
byId.get('inp-text').value = 'наступай'; byId.get('inp-text').fire('keydown', { key: 'Enter' });
const missing = ids.filter((id) => !byId.get(id));
console.log(`dom smoke ok: ${ids.length} elements, callbacks: ${[...new Set(calls)].join(',')}, missing: ${missing.length}`);

import { SERVICES, type Ledger } from '../agents/billing.ts';
import type { AgentRole, Place } from '../sim/actions.ts';
import { BUILDABLE, BUILDINGS, SLOTS, part, type BuildingType, type Design, type Slot } from '../sim/catalog.ts';
import { computeStats, designKey, validateDesign, type Stats } from '../sim/design.ts';
import { UNIT_CAP, WORKER, type Side } from '../sim/world.ts';
import type { Atlas } from '../render/atlas.ts';
import type { RobotBank } from '../render/robots.ts';
import type { Pick, Scene } from '../render/scene.ts';
import type { Info, Match, TestStand } from '../game.ts';
import { fill, h, mmss, num } from './dom.ts';
import { quick, t } from './i18n.ts';
import { Minimap } from './minimap.ts';
import type { Sound } from './sound.ts';
import type { Settings } from './store.ts';

/** Нормировка трёх шкал макета: броня, мощь, скорость. */
export const scales = (s: Stats): [number, number, number] => [
  Math.min(1, (s.hp / 800) * 0.5 + (s.armorFront / 17) * 0.32 + (s.armorSide / 11) * 0.18),
  Math.min(1, (s.sustainedDps / 50) * 0.72 + (s.range / 26) * 0.34),
  Math.min(1, s.speed / 5.8),
];
export interface HudDeps { scene: Scene; atlas: Atlas; bank: RobotBank; settings: Settings; ledger: Ledger; stand: TestStand; sound: Sound; toggleMic: () => void; menu: () => void; bill: () => void }
export type MicState = 'off' | 'listen' | 'think';
const REST_WAVE = [0.12, 0.3, 0.55, 0.85, 1, 0.7, 0.45, 0.22, 0.1];

export class Hud {
  root = h('div.hud'); d: HudDeps; m!: Match; mini: Minimap; mic: MicState = 'off'; level = 0; picked: Pick = null;
  private r: Record<string, HTMLElement> = {}; private dirty = true; private sig = ''; private pvSig = ''; private place: Place = 'base';
  private pop: HTMLElement | null = null; private popFor = ''; private wave: HTMLElement[] = []; private progress: (() => void)[] = [];
  private faceT = 0; private face = ''; private talkT = 0; private blink = 2; private lowTold = false;

  constructor(d: HudDeps) {
    this.d = d; this.mini = new Minimap(() => d.scene);
    document.addEventListener('pointerdown', (e) => { if (this.pop && !this.pop.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-pop]')) this.closePop(); });
  }
  setMatch(m: Match): void {
    this.m = m; this.sig = this.pvSig = ''; this.picked = null; this.closePop(); this.mini.setWorld(m.world); this.lowTold = false; this.face = '';
    this.build();
    m.agents.onChange = () => { this.dirty = true; };
    this.dirty = true; this.tick();
  }
  /** Полная перерисовка: например, после смены языка. */
  rebuild(): void { this.setMatch(this.m); }
  private icon(k: string, w: number, hh = w): HTMLElement { const c = this.d.atlas.canvas('i_' + k, w, hh); c.className = 'ico'; return c; }
  private get my(): boolean { return this.m.me === 0; }

  /** Каркас интерфейса; содержимое обновляют tick() и paint*(). */
  private build(): void {
    const m = this.m, R: Record<string, HTMLElement> = this.r = {}, w = m.world, lvl = m.level.n;
    const res = (k: string, ic: string, tip: string): HTMLElement => h('div.res', { title: t(tip), 'data-res': k }, this.icon(ic, 30, 24), R[k] = h('b'), R[k + '2'] = h('small'));
    const top = h('div.bar.top.panel', null,
      this.my ? [res('metal', 'metal', 'res.metal'), res('comps', 'gear', 'res.comps'), res('power', 'energy', 'res.power'), w.cfg.crystals ? res('crystals', 'crystal', 'res.crystals') : null, res('units', 'units', 'res.units')] : null,
      h('div.lvl', null, h('b', null, lvl ? t('menu.level', { n: lvl }) : t('lv.0')), h('small', null, lvl ? t('lv.' + Math.min(8, lvl)) : ''), R.clock = h('span.clock')));
    const speeds = [0, 1, 2, 3].map((n) => h('button.sp', { title: n ? t('speed.x', { n }) : t('speed.pause'), 'data-speed': n, onclick: () => this.setSpeed(n === 0 && m.speed === 0 ? 1 : n) }, n ? '×' + n : '❚❚'));
    const sys = h('div.bar.sys.panel', null, speeds,
      h('button.coins', { title: t('res.coins'), 'data-act': 'bill', onclick: () => { this.d.sound.ui('click'); this.d.bill(); } }, this.icon('coin', 20), R.coins = h('b')),
      h('button.gear', { title: t('menu.settings'), 'data-act': 'menu', onclick: () => { this.d.sound.ui('click'); this.d.menu(); } }, '☰'));
    this.mini.canvas.className = 'mini';
    const mm = h('div.panel.minimap', null, this.mini.canvas, h('button.front', { title: t('mm.front'), onclick: () => this.toFront() }, '⌖'));
    fill(this.root, top, sys, mm, R.tip = h('div.tip.panel.off'), R.toast = h('div.toasts'));
    this.root.classList.toggle('watch', !this.my);
    if (!this.my) { this.root.append(R.duel = h('div.duel')); return; }
    this.wave = REST_WAVE.map(() => h('i'));
    const grp = (g: string): HTMLElement => h('button.tool', { title: t('grp.' + g), 'data-pop': g, onclick: (e: Event) => this.openPop(g, e.currentTarget as HTMLElement) }, this.icon(g, 46, 38));
    R.mic = h('button.mic', { type: 'button', title: t('ag.mic'), 'aria-label': t('ag.mic'), 'data-act': 'mic', onclick: () => this.d.toggleMic() }, micSvg());
    R.input = h('input.bubble', { type: 'text', maxlength: '300', placeholder: t('ag.placeholder'), 'aria-label': t('ag.placeholder'), autocomplete: 'off' });
    this.root.append(
      R.plan = h('div.plan'), R.feed = h('div.feed', { 'aria-live': 'polite' }), R.prod = h('div.prod.panel'),
      h('div.side', null,
        R.preview = h('div.preview.panel'),
        h('div.agent.panel', null, R.face = h('div.face'),
          h('div.talk', null,
            R.say = h('div.say', { 'aria-live': 'polite' }), R.opts = h('div.opts'),
            h('form.ask', { onsubmit: (e: Event) => { e.preventDefault(); this.send(); } }, R.mic, h('div.wave', null, this.wave), R.input, h('button.send', { type: 'submit', title: t('ag.send'), 'aria-label': t('ag.send') }, '➤')),
            h('div.tools', null, grp('armor'), grp('gun'), grp('engine'), grp('module')))))); // четыре кнопки макета
  }
  setSpeed(n: number): void { this.m.speed = n; this.d.sound.ui('click'); this.tick(); }
  toFront(): void {
    const w = this.m.world, a = w.army(0).filter((u) => u.role === 'wave' || u.role === 'raid'), q = a.length ? a : w.army(0), c = w.sides[0].lastContact;
    if (c && w.time - c.t < 5) { this.d.scene.lookAt(c.x, c.y); return; }
    if (!q.length) { const p = w.hq(0); if (p) this.d.scene.lookAt(p.x, p.y); return; }
    this.d.scene.lookAt(q.reduce((n, u) => n + u.x, 0) / q.length + 3, q.reduce((n, u) => n + u.y, 0) / q.length);
  }
  focusInput(): void { (this.r.input as HTMLInputElement | undefined)?.focus(); }
  send(text?: string, role?: AgentRole): void {
    const i = this.r.input as HTMLInputElement, s = (text ?? i.value).trim();
    if (!s) { if (this.m.agents.pending) this.m.agents.confirm(); return; }
    this.d.sound.ui('click'); i.value = ''; i.blur(); i.placeholder = '«' + s + '»'; void this.m.agents.submit(s, role);
  }
  /** Распознанная фраза показывается в том же пузыре, что и набранная. */
  heard(text: string): void {
    const i = this.r.input as HTMLInputElement | undefined; if (!i) return;
    i.value = ''; i.placeholder = '«' + text + '»'; i.classList.add('heard'); setTimeout(() => i.classList.remove('heard'), 1600);
  }
  toast(text: string, tone: 'info' | 'warn' | 'good' = 'info', at?: { x: number; y: number }): void {
    const box = this.r.toast!, e = h('div.toast.' + tone, at ? { onclick: () => this.d.scene.lookAt(at.x, at.y), role: 'button' } : null, text); box.append(e);
    while (box.children.length > 4) box.firstChild!.remove();
    setTimeout(() => { e.classList.add('out'); setTimeout(() => e.remove(), 500); }, 5200);
  }
  onInfo(e: Info): void {
    if (e.side !== this.m.me) return;
    const at = e.x !== undefined && e.y !== undefined ? { x: e.x, y: e.y } : undefined;
    if (at && ['baseAttacked', 'workerLost', 'buildLost', 'newModel'].includes(e.code)) this.mini.ping(at.x, at.y);
    let s = t('ev.' + e.code), tone: 'info' | 'warn' | 'good' = 'info';
    if (e.code === 'newModel') { const d = this.m.world.sides[0].seen.get(e.a ?? '')?.design; if (!d) return; s += `: ${t('p.chassis.' + d.chassis)} · ${t('p.weapon.' + d.weapon)}`; tone = 'warn'; }
    else if (e.code === 'buildDone' || e.code === 'buildLost' || e.code === 'baseAttacked') { s += ': ' + t('b.' + e.a).toLowerCase(); tone = e.code === 'buildDone' ? 'good' : 'warn'; }
    else if (e.code === 'batchDone') { s += `: ${e.a} ×${e.n}`; tone = 'good'; }
    else if (e.code === 'waveGo') s += ` (${e.n})`;
    else if (e.code !== 'freeWorker') tone = 'warn';
    if (e.code === 'baseAttacked' || e.code === 'waveLost') this.d.sound.ui('warn'); else if (e.code === 'buildDone') this.d.sound.ui('done');
    this.toast(s, tone, at);
  }

  // ───────── Обновление несколько раз в секунду ─────────
  tick(): void {
    const m = this.m, w = m.world, S = w.sides[0], r = this.r, set = (k: string, v: string): void => { const e = r[k]; if (e && e.textContent !== v) e.textContent = v; };
    set('clock', mmss(w.time)); set('coins', this.d.ledger.balance.toFixed(1));
    this.root.querySelectorAll<HTMLElement>('.sp').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === m.speed));
    const led = this.d.ledger; this.root.querySelector('.coins')?.classList.toggle('low', !!led.blocked() || led.low());
    if (this.my) {
      set('metal', num(S.metal)); set('metal2', S.incomeRate ? '+' + S.incomeRate.toFixed(0) + '/' + t('st.sec') : '');
      set('comps', num(S.comps)); set('comps2', S.fab ? '▲' : ''); set('crystals', num(S.crystals));
      set('power', `${Math.round(S.demand)}/${Math.round(S.supply)}`); r.power!.parentElement!.classList.toggle('bad', S.ratio < 0.98); set('units', `${w.unitCount(0)}/${UNIT_CAP}`);
      this.paintPlan(); this.paintProd(); this.paintPreview();
      if (led.low() && !this.lowTold) { this.lowTold = true; this.toast(t('ai.lowBalance'), 'warn'); }
      for (const f of this.progress) f();
    } else this.paintDuel();
    this.mini.draw(this.d.scene); this.paintTip();
  }
  /** Каждый кадр: портрет, волна микрофона, реплика. */
  frame(dt: number): void {
    if (!this.my) return;
    if (this.dirty) { this.dirty = false; this.paintAgent(); this.paintPreview(); }
    this.faceT += dt;
    const a = this.m.agents, busy = this.mic === 'think' || a.busy > 0;
    this.wave.forEach((e, i) => {
      const v = this.mic === 'listen' ? Math.min(1, this.level * (1.4 - Math.abs(i - 4) * 0.2)) * (0.55 + 0.45 * Math.sin(this.faceT * 21 + i * 1.9)) : busy ? 0.35 + 0.3 * Math.sin(this.faceT * 8 - i * 0.7) : REST_WAVE[i]! * 0.55;
      e.style.transform = `scaleY(${Math.max(0.08, v).toFixed(2)})`;
    });
    this.talkT = Math.max(0, this.talkT - dt); this.blink -= dt; if (this.blink < -0.13) this.blink = 2 + Math.random() * 3.5;
    const f = busy ? 'think' : this.talkT > 0 && a.mood === 'alert' && this.faceT % 1 < 0.6 ? 'alert' : this.talkT > 0 && Math.floor(this.faceT * 9) % 2 ? 'talk' : this.blink < 0 ? 'blink' : 'idle';
    if (f !== this.face) { this.face = f; fill(this.r.face!, this.d.atlas.canvas('face_' + f, 138, 149)); }
  }

  private paintAgent(): void {
    const a = this.m.agents, r = this.r, last = [...a.log].reverse().find((l) => l.who !== 'player'), say = a.busy ? t('ag.thinking') : last?.text ?? t('ag.greet'), box = r.say!;
    if (box.dataset.t !== say) { box.dataset.t = say; if (!a.busy && last) this.talkT = Math.min(4, 0.6 + say.length * 0.035); }
    fill(box, h('b', { class: last?.who === 'tactician' ? 'tac' : '' }, t('ag.' + (last?.who ?? 'engineer')) + ' '), say);
    box.className = 'say ' + (a.busy ? 'busy' : last?.tone ?? '');
    fill(r.opts!, a.clarify ? a.clarify.options.map((o) => h('button.opt', { onclick: () => this.send(o, a.clarify!.role) }, o)) : null);
    fill(r.feed!, a.log.filter((l) => a.busy || l !== last).slice(-4).map((l) => h(`div.line.${l.who}.${l.tone}`, null, h('b', null, t('ag.' + l.who)), ' ', l.text)));
  }
  setMic(s: MicState): void {
    this.mic = s; const e = this.r.mic; if (!e) return;
    e.className = s === 'off' ? 'mic' : 'mic ' + s; const i = this.r.input as HTMLInputElement, busy = [t('ag.listening'), t('ag.recognizing')];
    if (s !== 'off') i.placeholder = busy[s === 'listen' ? 0 : 1]!; else if (busy.includes(i.placeholder)) i.placeholder = t('ag.placeholder');
  }

  // ───────── План боя ─────────
  private paintPlan(): void {
    const w = this.m.world, P = w.sides[0].plan, army = w.army(0), ready = army.filter((u) => u.role === 'wait').length, fight = army.filter((u) => u.role === 'wave' || u.role === 'raid').length, undo = !!this.m.agents.undo;
    const box = this.r.plan!, key = JSON.stringify([P, ready, fight, undo]); if (box.dataset.k === key) return; box.dataset.k = key;
    const chip = (s: string, c = ''): HTMLElement => h('span.chip' + (c ? '.' + c : ''), null, s), pc = (v: number): number => Math.round(v * 100);
    fill(box, h('button.chip.main', { 'data-pop': 'tactics', title: t('ta.title'), onclick: (e: Event) => this.openPop('tactics', e.currentTarget as HTMLElement) }, '⚑ ', t('stance.' + P.stance), ' ▾'),
      chip(t('formation.' + P.formation)), chip(t('distance.' + P.distance)),
      P.target !== 'nearest' ? chip(t('target.' + P.target)) : null, P.route !== 'direct' ? chip(t('route.' + P.route)) : null,
      P.raidShare ? chip(t('ta.raid', { n: pc(P.raidShare) })) : null, P.guards ? chip(t('ta.guards', { n: P.guards })) : null, P.retreatHp ? chip(t('ta.repair', { n: pc(P.retreatHp) })) : null,
      P.stance === 'advance' ? chip(t('ta.wave', { a: ready, b: P.waveSize }), 'cnt') : null, fight ? chip(t('ta.fight', { n: fight }), 'cnt') : null,
      undo ? h('button.chip.undo', { onclick: () => this.m.agents.undoPlan() }, '↶ ', t('ta.undo')) : null);
  }

  // ───────── Предпросмотр и подтверждение ─────────
  private bars(now: Stats, next: Stats | null): HTMLElement {
    const a = scales(now), b = next ? scales(next) : a;
    return h('div.bars', null, (['armor', 'fire', 'speed'] as const).map((k, i) => {
      const lo = Math.min(a[i]!, b[i]!), hi = Math.max(a[i]!, b[i]!), up = b[i]! > a[i]!, df = hi - lo > 0.012;
      return h('div.stat', null, h('label', null, t('st.' + k), df ? h('em', { class: up ? 'up' : 'down' }, up ? ' ▲' : ' ▼') : null),
        h('div.seg', null, h('i.fill', { style: `width:${(lo * 100).toFixed(1)}%` }), df ? h('i.' + (up ? 'gain' : 'loss'), { style: `left:${(lo * 100).toFixed(1)}%;width:${((hi - lo) * 100).toFixed(1)}%` }) : null));
    }));
  }
  private paintPreview(): void {
    const a = this.m.agents, w = this.m.world, S = w.sides[0], p = a.pending, cr = w.cfg.crystals, box = this.r.preview!;
    const sig = JSON.stringify([designKey(S.design), S.designName, p ? [p.at, p.batch, p.proposal && designKey(p.proposal.design), p.actions.length, p.name, w.count(0, 'factory', true)] : 0]);
    if (sig === this.pvSig) return; this.pvSig = sig;
    const d = p?.proposal?.design ?? S.design, now = computeStats(S.design, cr), next = p?.proposal ? computeStats(d, cr) : null, st = next ?? now, pic = h('div.pic');
    void this.d.bank.portrait(d, 0, p ? 190 : 250, p ? 112 : 138, 0.38).then((c) => { if (this.pvSig === sig) fill(pic, c); });
    box.classList.toggle('card', !!p);
    if (!p) {
      fill(box, h('div.pvrow', null, pic, h('div.info', null, this.bars(now, null))),
        h('div.cap', null, h('b', null, S.designName), h('span', null, `${t('p.chassis.' + d.chassis)} · ${t('p.weapon.' + d.weapon)} · ${t('p.drive.' + d.drive)}`), h('span.price', { title: t('st.cost') }, this.icon('metal', 18, 13), now.metal, this.icon('gear', 15), now.comps, now.crystals ? [this.icon('crystal', 15), now.crystals] : null)));
      return;
    }
    const btns = h('div.btns', null,
      h('button.ok', { 'data-act': 'confirm', onclick: () => { this.d.sound.ui('ok'); a.confirm(); } }, p.actions.length ? t('card.accept') : t('card.confirm')),
      h('button', { 'data-act': 'refine', onclick: () => this.focusInput() }, t('card.refine')),
      h('button.no', { 'data-act': 'cancel', onclick: () => { this.d.sound.ui('click'); a.cancel(); } }, t('card.cancel')));
    const head = h('div.chead', null, h('b', null, p.source === 'event' ? t('card.offer') : p.proposal ? t('card.new') : t('card.batch')), p.proposal ? h('span', null, p.name ?? '') : null);
    if (p.actions.length) { fill(box, head, h('p.offer', null, p.say), btns); return; }
    const i0 = (v: number): string => num(v), i1 = (v: number): string => v.toFixed(1);
    const row = (k: string, x: number, y: number, f: (v: number) => string, better: 1 | -1): HTMLElement => {
      const same = Math.abs(x - y) < 0.05;
      return h('tr', { class: same ? '' : (y - x) * better > 0 ? 'up' : 'down' }, h('th', null, t(k)), h('td', null, f(x)), h('td', null, same ? '=' : '→ ' + f(y)));
    };
    const table = next ? h('table.cmp', null, row('st.hp', now.hp, st.hp, i0, 1), row('st.range', now.range, st.range, i1, 1), row('st.speed', now.speed, st.speed, i1, 1), row('st.mass', now.mass, st.mass, i0, -1), row('st.cost', now.value, st.value, i0, -1), row('st.time', now.time, st.time, i1, -1)) : null;
    const diff = p.proposal ? h('div.diff', null, SLOTS.filter((s) => S.design[s] !== d[s]).map((s) => this.diff(s, S.design, d, p.proposal!.auto.includes(s), p.proposal!.compromise.includes(s)))) : null;
    const issues = validateDesign(d, w.rules(0)).filter((q) => !q.fatal).map((q) => h('div.issue', null, '⚠ ', q.code === 'heat' ? t('is.heat', { v: Math.round(st.duty * 100) }) : q.code === 'stability' ? t('is.stab') : t('is.slow')));
    if (st.mustStop && st.recoil <= st.stability) issues.push(h('div.issue', null, '⚠ ', t('is.stab')));
    const lim = (k: string, v: number, c: number): HTMLElement => h('span.lim', { class: v > c ? 'over' : '' }, `${t(k)} ${Math.round(v)}/${Math.round(c)}`), trial = h('div.trial'), n = p.batch;
    if (next) this.trials(trial, d, sig);
    const again = (k: number): void => { p.batch = Math.max(1, Math.min(12, n + k)); this.paintPreview(); };
    const total = h('div.total', null,
      h('div.count', null, h('button', { 'aria-label': '−', onclick: () => again(-1) }, '−'), h('b', null, t('card.total', { n })), h('button', { 'aria-label': '+', onclick: () => again(1) }, '+')),
      h('div.sum', null, this.icon('metal', 22, 16), num(st.metal * n), this.icon('gear', 18), num(st.comps * n), st.crystals ? [this.icon('crystal', 18), num(st.crystals * n)] : null, ' ⏱ ', mmss((st.time * n) / Math.max(1, w.count(0, 'factory', true)))));
    fill(box, head, h('div.pvrow', null, pic, h('div.info', null, this.bars(now, next))), diff,
      h('div.cols', null, table, h('div.right', null, h('div.lims', null, lim('st.kw', st.power, st.powerCap), lim('st.volume', st.volume, st.volumeCap), lim('st.stab', st.recoil, st.stability), lim('st.heat', st.heatRate, st.coolRate)), issues, trial)),
      total, next ? h('small.note', null, t('card.next')) : null, btns);
  }
  private diff(s: Slot, a: Design, b: Design, auto: boolean, soft: boolean): HTMLElement {
    return h('span.d' + (soft ? '.soft' : auto ? '.auto' : ''), null, h('i', null, t('slot.' + s)), ' ', h('s', null, t(`p.${s}.${a[s]}`)), ' → ', h('b', null, t(`p.${s}.${b[s]}`)));
  }
  /** Испытание до производства: пять боёв на ровной арене при равных бюджетах. */
  private trials(box: HTMLElement, d: Design, sig: string): void {
    const w = this.m.world, S = w.sides[0], cr = w.cfg.crystals, seen = [...S.seen.values()].sort((a, b) => b.last * 0.02 + b.count - a.last * 0.02 - a.count)[0];
    const line = (label: string, foe: Design): HTMLElement => {
      const v = h('b', null, '…');
      void this.d.stand.run(d, foe, cr).then((r) => {
        if (this.pvSig !== sig) return;
        const q = r.score; v.className = q > 0.08 ? 'up' : q < -0.08 ? 'down' : '';
        v.textContent = `${t(q > 0.08 ? 'card.win' : q < -0.08 ? 'card.lose' : 'card.even')} ${q > 0 ? '+' : q < 0 ? '−' : ''}${Math.abs(Math.round(q * 100))}`;
      });
      return h('div', null, label, ': ', v);
    };
    fill(box, h('i', null, t('card.trial')), line(t('card.vsold'), S.design), seen ? line(t('card.vsseen', { n: `${t('p.chassis.' + seen.design.chassis)} · ${t('p.weapon.' + seen.design.weapon)}` }), seen.design) : null);
  }

  // ───────── Производство и стройка ─────────
  private paintProd(): void {
    const w = this.m.world, S = w.sides[0], fs = w.buildings.filter((b) => b.side === 0 && b.type === 'factory' && b.done), sites = w.buildings.filter((b) => b.side === 0 && !b.done);
    const list = BUILDABLE.filter((b) => S.buildings.includes(b)), chk = list.map((b) => w.buildCheck(0, b, this.place)), nw = w.workers(0).length, full = w.unitCount(0) >= UNIT_CAP;
    const working = sites.map((b) => w.units.some((u) => u.site === b.id && u.job === 'build' && u.phase === 'work'));
    const sig = JSON.stringify([S.queue.map((q) => [q.id, q.started, q.done, q.count]), fs.map((f) => [f.id, f.job?.batch.id]), sites.map((b) => [b.id, b.builders]), working, chk, this.place, S.workerTarget, S.batchSize, S.autoBatch, S.crystalReserve, nw, full]);
    if (sig === this.sig) return; this.sig = sig; this.progress = [];
    const redo = (): void => { this.d.sound.ui('click'); this.sig = ''; this.tick(); };
    const act = (a: Parameters<typeof w.apply>[1]): void => { const r = w.apply(0, a); if (!r.ok) this.toast(t('why.' + r.code), 'warn'); redo(); };
    const step = (label: string, v: string, f: (d: number) => void, id: string): HTMLElement => h('div.step', { 'data-step': id }, h('span', null, label), h('button', { 'aria-label': label + ' −', onclick: () => f(-1) }, '−'), h('b', null, v), h('button', { 'aria-label': label + ' +', onclick: () => f(1) }, '+'));
    const qs = S.queue.slice(0, 4).map((q) => {
      const jobs = fs.filter((f) => f.job?.batch.id === q.id), bar = h('i'), pic = h('div.qpic'), st = computeStats(q.design, w.cfg.crystals);
      void this.d.bank.portrait(q.design, 0, 74, 48, 0.4).then((c) => fill(pic, c));
      this.progress.push(() => { const part = jobs.reduce((n, f) => n + (f.job?.batch.id === q.id ? f.job.progress : 0), 0); bar.style.width = `${Math.min(100, ((q.done + part) / q.count) * 100).toFixed(1)}%`; });
      const wait = q.started < q.count && fs.some((f) => !f.job) ? (full ? t('pr.cap') : t('pr.wait')) : '';
      return h('div.q', { title: `${q.name} · ${st.metal}/${st.comps}${st.crystals ? '/' + st.crystals : ''}` }, pic, h('div', null, h('b', null, q.name), h('span', null, `${q.done}/${q.count}`)), wait ? h('em', null, wait) : null, h('u', null, bar));
    });
    const places: Place[] = w.map.pads.some((p) => p.side === -1) ? ['base', 'forward', 'north', 'south'] : ['base'];
    const btn = (b: BuildingType, i: number): HTMLElement => {
      const D = BUILDINGS[b], c = chk[i], k = w.crystalCost(D);
      return h('button.b', { 'data-build': b, class: c ? 'dis' : '', title: `${t('b.' + b)} — ${t('bt.' + b)} ${t('bt.note')}${c ? '\n' + t('why.' + c) : ''}`, onclick: () => act({ type: 'build', building: b, place: this.place, workers: 1 }) },
        this.d.atlas.canvas('b_' + b, 50, 38), h('span', null, D.metal, D.comps ? `·${D.comps}` : '', k ? h('em', null, `·${k}`) : null));
    };
    const site = (b: (typeof sites)[0], i: number): HTMLElement => {
      const s = h('span'); this.progress.push(() => { s.textContent = `${t('b.' + b.type)}: ${working[i] || b.progress > 0.99 ? t('pr.site', { p: Math.round(b.progress * 100) }) : t('pr.noworker')}`; });
      return h('div.site', null, s, h('button', { title: t('pr.two'), class: b.builders > 1 ? 'on' : '', onclick: () => { b.builders = b.builders > 1 ? 1 : 2; redo(); } }, '×2'), h('button', { title: t('card.cancel') + ' (75%)', onclick: () => act({ type: 'cancel_build', building: b.type }) }, '✕'));
    };
    fill(this.r.prod!,
      h('div.col.queue', null, h('h4', null, t('pr.queue')), h('div.qs', null, qs.length ? qs : h('small', null, t('pr.empty'))),
        h('div.row', null, step(t('pr.batch'), String(S.batchSize), (d) => { S.batchSize = Math.max(1, Math.min(12, S.batchSize + d)); redo(); }, 'batch'),
          h('button.go', { 'data-act': 'batch', onclick: () => act({ type: 'start_batch', count: S.batchSize }) }, t('pr.start')),
          h('button.tg', { class: S.autoBatch ? 'on' : '', title: t('pr.repeat'), onclick: () => { S.autoBatch = !S.autoBatch; redo(); } }, '⟳ ', t('pr.repeat')),
          S.queue.length ? h('button.x', { title: t('pr.cancel'), onclick: () => act({ type: 'cancel_batch' }) }, '✕') : null)),
      h('div.col.build', null, h('h4', null, t('pr.build'), places.length > 1 ? h('span.places', null, places.map((p) => h('button', { class: p === this.place ? 'on' : '', onclick: () => { this.place = p; redo(); } }, t('pl.' + p)))) : null),
        h('div.bs', null, list.map(btn)),
        h('div.row', null, step(t('pr.workers'), `${nw}/${S.workerTarget}`, (d) => act({ type: 'set_workers', count: S.workerTarget + d }), 'workers'),
          w.cfg.crystals ? step(t('pr.reserve'), String(Math.round(S.crystalReserve)), (d) => act({ type: 'set_reserve', crystals: Math.max(0, S.crystalReserve + d * 10) }), 'reserve') : null, sites.map(site))));
    for (const f of this.progress) f();
  }

  // ───────── Всплывающие быстрые приказы ─────────
  private openPop(g: string, at: HTMLElement): void {
    const again = this.popFor === g; this.closePop(); if (again) return;
    this.d.sound.ui('click'); this.popFor = g;
    const w = this.m.world, S = w.sides[0], tier2 = w.rules(0).tier2, role: AgentRole = g === 'tactics' ? 'tactician' : 'engineer';
    const lock = (i: number): boolean => ((g === 'armor' && i === 4) || (g === 'gun' && i > 5)) && !tier2;
    const slots: Slot[] = ({ armor: ['armorFront', 'armorSide'], gun: ['weapon'], engine: ['chassis', 'drive', 'engine'], module: ['cooling', 'module', 'reactor'] } as Record<string, Slot[]>)[g] ?? [];
    const p = this.pop = h('div.pop.panel', null, h('h4', null, t('grp.' + g)), slots.length ? h('small', null, slots.map((s) => `${t('slot.' + s)}: ${t(`p.${s}.${S.design[s]}`)}`).join(' · ')) : null,
      quick(g).map((s, i) => h('button', { class: lock(i) ? 'dis' : '', title: lock(i) ? t('b.lab') : '', onclick: () => { this.closePop(); this.send(s, role); } }, s, lock(i) ? ' 🔒' : '')));
    this.root.append(p);
    const r = at.getBoundingClientRect(), q = p.getBoundingClientRect();
    p.style.left = Math.max(8, Math.min(innerWidth - q.width - 8, r.left + r.width / 2 - q.width / 2)) + 'px'; p.style.top = (r.top > innerHeight / 2 ? r.top - q.height - 8 : r.bottom + 8) + 'px';
  }
  closePop(): void { this.pop?.remove(); this.pop = null; this.popFor = ''; }

  // ───────── Карточка выбранного объекта ─────────
  private paintTip(): void {
    const e = this.r.tip!, w = this.m.world; let p = this.picked;
    if (p?.kind === 'unit' && (!w.byId.has(p.u.id) || (this.my && p.u.side === 1 && !w.sees(0, p.u.x, p.u.y)))) p = null;
    if (p?.kind === 'building' && !w.byId.has(p.b.id)) p = null;
    this.picked = p; this.d.scene.pickId = p?.kind === 'unit' ? p.u.id : p?.kind === 'building' ? p.b.id : 0;
    e.classList.toggle('off', !p); if (!p) { e.dataset.k = ''; return; }
    const show = (key: string, ...kids: (HTMLElement | null)[]): void => { if (e.dataset.k !== key) { e.dataset.k = key; fill(e, ...kids); } }, hp = (a: number, b: number): string => `${t('st.hp')} ${Math.ceil(a)}/${Math.round(b)}`;
    if (p.kind === 'unit') {
      const u = p.u, s = u.st, key = [u.id, Math.round(u.hp), u.role, Math.round(u.load)].join();
      if (u.kind === 'worker') show(key, h('b', null, t('unit.worker')), h('span', null, `${hp(u.hp, u.maxHp)} · ${Math.round(u.load)}/${u.loadKind === 'metal' ? WORKER.cap : WORKER.crystalCap}`));
      else show(key, h('b', null, u.name === 'Garrison' ? t('unit.garrison') : u.name), h('span', null, `${t('p.chassis.' + u.design.chassis)} · ${t('p.weapon.' + u.design.weapon)} · ${t('p.drive.' + u.design.drive)}`),
        h('span', null, `${hp(u.hp, u.maxHp)} · ${t('st.armor')} ${s.armorFront}/${s.armorSide} · ${t('st.range')} ${s.range} · ${t('st.speed')} ${s.speed.toFixed(1)}`), u.side === 0 || !this.my ? h('small', null, t('role.' + u.role)) : null);
    } else if (p.kind === 'building') {
      const b = p.b, note = !b.done ? t('pr.site', { p: Math.round(b.progress * 100) }) : b.type === 'hq' || b.type === 'artillery' ? '' : t('bt.' + b.type);
      show([b.id, Math.round(b.hp), note].join(), h('b', null, t('b.' + b.type)), h('span', null, hp(b.hp, b.maxHp)), note ? h('small', null, note) : null);
    } else { const d = w.deposits[p.id]!, left = num(Math.max(0, d.left)); show(`d${d.id}${left}`, h('b', null, t('dep.' + d.kind)), h('span', null, t('dep.left', { n: left }))); }
  }

  // ───────── Наблюдение «ИИ против ИИ» ─────────
  private paintDuel(): void {
    const w = this.m.world, cr = w.cfg.crystals, box = this.r.duel!, gen = (s: Side): string => this.m.generals.find((g) => g.side === s)?.lastSay ?? '';
    const key = JSON.stringify(([0, 1] as const).map((s) => { const S = w.sides[s]; return [S.design, S.plan, w.unitCount(s), Math.round(S.metal / 20), Math.round(S.comps / 20), Math.round(S.crystals / 5), S.stats.kills, gen(s)]; }));
    if (box.dataset.k === key) return; box.dataset.k = key;
    fill(box, ([0, 1] as const).map((s) => {
      const S = w.sides[s], P = S.plan, pic = h('div.pic'), hq = w.hq(s); void this.d.bank.portrait(S.design, s, 150, 92, s ? Math.PI - 0.4 : 0.4).then((c) => fill(pic, c));
      return h('div.duelist.panel.s' + s, null, pic, h('div', null, h('h4', null, t('side.' + s), ' · ', h('b', null, S.designName)), this.bars(computeStats(S.design, cr), null),
        h('small', null, `${t('res.metal')} ${num(S.metal)} · ${t('res.comps')} ${num(S.comps)}${cr ? ` · ${t('res.crystals')} ${num(S.crystals)}` : ''}`),
        h('small', null, `${t('res.units')} ${w.unitCount(s)} · ${t('end.kills')} ${S.stats.kills}/${S.stats.losses} · ${t('b.hq')} ${hq ? Math.ceil((hq.hp / hq.maxHp) * 100) : 0}%`),
        h('small.pl', null, `${t('stance.' + P.stance)} · ${t('formation.' + P.formation)} · ${t('distance.' + P.distance)} · ${t('route.' + P.route)}`), gen(s) ? h('p', null, '«' + gen(s) + '»') : null));
    }));
  }
}
function micSvg(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24');
  for (const d of ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M6 11.5a6 6 0 0 0 12 0M12 17.5V21M8.5 21h7']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
/** Таблица расходов по четырём сервисам — для окна «Расходы на AI». */
export function billTable(l: Ledger): HTMLElement {
  return h('table.bill', null, h('tr', null, h('th'), ['bill.calls', 'bill.tokens', 'bill.sec', 'bill.ms', 'bill.err', 'bill.coins'].map((k) => h('th', null, t(k)))),
    SERVICES.map((s) => { const u = l.use[s]; return h('tr', { 'data-service': s }, h('th', null, t('bill.' + s)), h('td', null, u.calls), h('td', null, u.tokensIn || u.tokensOut ? `${num(u.tokensIn)} / ${num(u.tokensOut)}` : '—'), h('td', null, u.seconds ? u.seconds.toFixed(1) : '—'), h('td', null, u.calls ? Math.round(u.ms / u.calls) : '—'), h('td', null, u.errors), h('td', null, u.coins.toFixed(2))); }));
}

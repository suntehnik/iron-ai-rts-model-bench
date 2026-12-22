// In-match interface: resources, notices, production/tactics/intel tabs, and the constructor
// panel with the engineer, the microphone and the model preview (after the mock-up).
import { t, tk, getLang } from '../i18n/index.ts';
import type { Key } from '../i18n/index.ts';
import type { Match } from '../match.ts';
import type { Outcome, Choice } from '../agents/service.ts';
import { describeDesign, describeAction } from '../agents/describe.ts';
import { spent, charge, totalCalls, canSpend } from '../agents/usage.ts';
import type { Service } from '../agents/usage.ts';
import { applyActions, parseAction, allowedBuildings, resolveDesign, STANCES, ROUTES, FORMATIONS, RANGES, FOCUSES } from '../sim/actions.ts';
import type { Action } from '../sim/actions.ts';
import { computeStats, validateDesign, cloneDesign } from '../sim/design.ts';
import type { Design, Stats } from '../sim/design.ts';
import { ARMOR_IDS, CHASSIS_IDS, DRIVE_IDS, MODULE_IDS, WEAPON_IDS, ARMOR, WEAPONS } from '../sim/parts.ts';
import { firepower, effectiveFront, costValue } from '../sim/solver.ts';
import { BUILDINGS } from '../sim/buildings.ts';
import { buildError } from '../sim/construction.ts';
import { getLevel } from '../sim/levels.ts';
import { designRules, mapOf } from '../sim/world.ts';
import { laneRoute } from '../sim/units.ts';
import { standFight } from '../sim/stand.ts';
import { SLOTS } from '../sim/types.ts';
import type { BuildingType, Notice, SlotId, World } from '../sim/types.ts';
import { PALETTES, robotHull, turretModel } from '../render/models.ts';
import { drawModel, transform } from '../render/solid.ts';
import type { Renderer } from '../render/renderer.ts';
import { drawPortrait } from './portrait.ts';
import type { Voice, Heard } from './voice.ts';
import type { Audio } from './audio.ts';
import { ICONS } from './icons.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (v: number) => Math.floor(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

type Tab = 'production' | 'tactics' | 'intel' | null;
type PartKind = 'chassis' | 'armor' | 'weapon' | 'drive' | 'modules';

export interface HudCallbacks {
  menu(): void;
  restart(): void;
  next(): void;
}

/**
 * Update the children of `old` in place. Panels redraw several times a second; replacing a
 * button between mouse down and up would swallow the player's click.
 */
function patch(old: Node, next: Node): void {
  const before = [...old.childNodes];
  const after = [...next.childNodes];
  after.forEach((want, i) => {
    const have = before[i];
    if (!have) old.appendChild(want);
    else if (have.nodeName !== want.nodeName) old.replaceChild(want, have);
    else if (have instanceof Element) {
      const w = want as Element;
      for (const a of [...have.attributes]) if (!w.hasAttribute(a.name)) have.removeAttribute(a.name);
      for (const a of [...w.attributes]) if (have.getAttribute(a.name) !== a.value) have.setAttribute(a.name, a.value);
      patch(have, w);
    } else if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
  });
  for (let i = after.length; i < before.length; i++) old.removeChild(before[i]);
}

export class Hud {
  root: HTMLElement;
  match: Match | null = null;
  private renderer: Renderer;
  private voice: Voice;
  private audio: Audio;
  private cb: HudCallbacks;
  private html = new Map<string, string>();
  private tab: Tab = null;
  private picker: PartKind | null = null;
  private slot: SlotId = 'A';
  private previewChoice = 0;
  private buildPlace: 'base' | 'forward' | 'north' | 'south' | '' = '';
  private twoWorkers = false;
  private heard = '';
  private busy = false;
  private noticeAt = 0;
  private toasts: { text: string; kind: string; until: number }[] = [];
  private lowFunds = false;
  private talkUntil = 0;
  private speaker: 'engineer' | 'commander' = 'engineer';
  private lastReply = '';
  private standText = '';
  private logOpen = false;
  private modal: 'help' | 'usage' | 'end' | null = null;
  private time = 0;
  private refreshIn = 0;
  private collapsed = false;

  constructor(root: HTMLElement, renderer: Renderer, voice: Voice, audio: Audio, cb: HudCallbacks) {
    this.root = root;
    this.renderer = renderer;
    this.voice = voice;
    this.audio = audio;
    this.cb = cb;
    root.addEventListener('click', (e) => this.click(e));
    voice.onHeard = (h) => this.onHeard(h);
    voice.onState = () => this.refresh();
    voice.onError = (kind) => this.toast(t(kind === 'denied' ? 'chat.micDenied' : kind === 'empty' ? 'chat.emptyVoice' : 'chat.noVoice'), 'bad');
  }

  attach(match: Match) {
    this.match = match;
    this.html.clear();
    this.tab = null;
    this.picker = null;
    this.slot = 'A';
    this.heard = '';
    this.lastReply = match.mode === 'spectate' ? t('ui.spectating') : t('chat.hello');
    this.standText = '';
    this.toasts = [];
    this.lowFunds = false;
    this.noticeAt = 0;
    this.modal = null;
    this.logOpen = false;
    this.busy = false;
    match.onOutcome = (o) => this.outcome(o);
    this.root.innerHTML = `
      <div id="top-left" class="panel"></div>
      <div id="top-center"></div>
      <div id="top-right"></div>
      <div id="side"></div>
      <div id="minimap-box" class="panel"><canvas id="minimap" width="300" height="180"></canvas></div>
      <div id="constructor" class="${match.mode === 'spectate' ? 'spectate' : ''}">
        <div id="proposal"></div>
        <div id="log"></div>
        <div id="picker"></div>
        <div class="panel model">
          <div id="slots"></div>
          <canvas id="preview" width="440" height="270"></canvas>
          <div id="bars"></div>
        </div>
        <div class="panel agent">
          <canvas id="portrait" width="200" height="220"></canvas>
          <div class="talk">
            <div class="row">
              <button id="mic" data-cmd="mic" title="${esc(t('chat.mic'))}">${ICONS.mic}</button>
              <canvas id="wave" width="120" height="60"></canvas>
              <div id="bubble" data-cmd="log" title="${esc(t('chat.history'))}"></div>
            </div>
            <form id="order" autocomplete="off">
              <input id="order-text" maxlength="400" placeholder="${esc(t('chat.placeholder'))}" />
              <button type="submit" title="${esc(t('chat.send'))}">${ICONS.send}</button>
            </form>
            <div id="parts"></div>
          </div>
        </div>
      </div>
      <div id="tooltip"></div>
      <div id="modal"></div>`;
    this.root.querySelector('#order')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = this.root.querySelector<HTMLInputElement>('#order-text')!;
      const text = input.value;
      input.value = '';
      input.blur();
      void this.order(text, false);
    });
    this.refresh();
  }

  private set(id: string, html: string) {
    if (this.html.get(id) === html) return;
    this.html.set(id, html);
    const el = this.root.querySelector(`#${id}`);
    if (!el) return;
    const next = document.createElement('template');
    next.innerHTML = html;
    patch(el, next.content);
  }

  toast(text: string, kind = 'info') {
    // a repeated notice refreshes its line instead of stacking another one
    this.toasts = this.toasts.filter((x) => x.text !== text);
    this.toasts.push({ text, kind, until: this.time + 5 });
    if (this.toasts.length > 4) this.toasts.shift();
    this.refresh();
  }

  async order(text: string, voice: boolean) {
    const m = this.match;
    if (!m || m.mode === 'spectate' || !text.trim()) return;
    this.heard = text.trim();
    this.busy = true;
    this.picker = null;
    this.logOpen = false;
    this.refresh();
    const out = await m.agents.handle(text, { voice });
    if (this.match !== m) return;
    this.busy = false;
    this.outcome(out);
  }

  private onHeard(h: Heard) {
    const m = this.match;
    if (!m) return;
    charge(m.usage, 'asr', `asr-${performance.now()}`, { seconds: h.seconds, latencyMs: h.latencyMs });
    void this.order(h.text, true);
  }

  private outcome(o: Outcome) {
    const m = this.match!;
    const replies = o.messages.filter((x) => x.from !== 'player');
    if (replies.length) {
      this.lastReply = replies.map((x) => x.text).join('\n');
      const agent = replies.find((x) => x.from === 'commander' || x.from === 'engineer');
      this.speaker = agent?.from === 'commander' ? 'commander' : 'engineer';
      this.talkUntil = this.time + Math.min(5, 1 + this.lastReply.length / 40);
      if (canSpend(m.usage)) this.audio.speak(this.lastReply, getLang(), (seconds) => charge(m.usage, 'tts', `tts-${performance.now()}`, { seconds }));
      this.audio.blip(o.proposal ? 'ask' : 'ok');
    }
    this.previewChoice = 0;
    const d = o.proposal?.choices[0]?.actions.find((a) => a.type === 'set_design');
    if (d && d.type === 'set_design') this.slot = d.slot;
    const tactic = o.applied.find((a) => a.type === 'set_tactics');
    if (tactic) this.showRoute();
    this.standText = '';
    this.refresh();
  }

  private showRoute() {
    const w = this.match!.world;
    const tac = w.sides[0].tactics;
    if (tac.stance !== 'advance') return;
    const lane = tac.route === 'north' ? 0 : tac.route === 'south' ? 2 : 1;
    this.renderer.showRoute([mapOf(w).rally[0], ...laneRoute(w, 0, lane)]);
  }

  private act(raw: unknown) {
    const a = parseAction(raw);
    if ('error' in a) return;
    const errors = applyActions(this.match!.world, 0, [a]);
    if (errors.length) {
      const e = errors[0];
      this.toast(e.code === 'build' ? `${tk('bld', e.building)}: ${tk('build.err', e.reason)}` : t('agent.rejected', { why: e.code }), 'bad');
    } else this.audio.blip('ok');
    if (a.type === 'set_tactics') this.showRoute();
  }

  private currentDesign(w: World): Design {
    const st = w.sides[0];
    return st.designs[this.slot] ?? st.designs[st.activeSlot] ?? st.designs.A!;
  }

  private previewDesign(w: World): { design: Design; before: Design; pending: boolean } {
    const m = this.match!;
    const before = this.currentDesign(w);
    const choice: Choice | undefined = m.agents.pending?.choices[this.previewChoice];
    const action = choice?.actions.find((a) => a.type === 'set_design');
    if (action && action.type === 'set_design') {
      const base = w.sides[0].designs[action.slot] ?? before;
      return { design: resolveDesign(w, 0, action.slot, action.design), before: base, pending: true };
    }
    return { design: before, before, pending: false };
  }

  private click(e: Event) {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    const m = this.match;
    if (!el || !m) return;
    this.audio.unlock();
    const [cmd, a, b] = el.dataset.cmd!.split(':');
    const w = m.world;
    const st = w.sides[0];
    switch (cmd) {
      case 'pause':
        m.paused = !m.paused;
        break;
      case 'speed':
        m.speed = m.speed >= 4 ? 1 : m.speed * 2;
        break;
      case 'menu':
        this.cb.menu();
        return;
      case 'retry':
        this.cb.restart();
        return;
      case 'next':
        this.cb.next();
        return;
      case 'help':
        this.modal = this.modal === 'help' ? null : 'help';
        break;
      case 'usage':
        this.modal = this.modal === 'usage' ? null : 'usage';
        break;
      case 'close':
        this.modal = null;
        break;
      case 'sound':
        this.audio.muted = !this.audio.muted;
        break;
      case 'voiceout':
        this.audio.voiceOut = !this.audio.voiceOut;
        break;
      case 'autonomy':
        m.agents.autonomy = !m.agents.autonomy;
        break;
      case 'limit':
        m.usage.limit = Math.max(0, m.usage.limit + Number(a));
        break;
      case 'tab':
        this.tab = this.tab === a ? null : (a as Tab);
        break;
      case 'collapse':
        this.collapsed = !this.collapsed;
        this.root.querySelector('#constructor')!.classList.toggle('collapsed', this.collapsed);
        break;
      case 'tactic':
        this.act({ type: 'set_tactics', [a]: a === 'retreatHp' || a === 'waveSize' ? Number(b) : a === 'escort' ? b === '1' : b });
        break;
      case 'batch':
        this.act({ type: 'set_batch_size', size: st.batchSize + Number(a) });
        break;
      case 'miners':
        this.act({ type: 'set_miners', count: st.minerTarget + Number(a) });
        break;
      case 'comp':
        this.act({ type: 'set_component_target', amount: st.compTarget + Number(a) });
        break;
      case 'crystal':
        this.act({ type: 'set_crystal_reserve', amount: st.crystalReserve + Number(a) });
        break;
      case 'prodpause':
        this.act({ type: 'pause_production', paused: !st.productionPaused });
        break;
      case 'restartbatch':
        this.act({ type: 'restart_batch' });
        break;
      case 'mix': {
        // cycle the number of this model in the production mix
        const plan = st.plan.map((p) => ({ ...p }));
        const at = plan.findIndex((p) => p.slot === a);
        if (at < 0) plan.push({ slot: a as SlotId, count: 2 });
        else {
          plan[at].count += Number(b);
          if (plan[at].count < 1 && plan.length > 1) plan.splice(at, 1);
          else plan[at].count = Math.max(1, plan[at].count);
        }
        this.act({ type: 'set_production', plan });
        break;
      }
      case 'build':
        this.act({ type: 'build', building: a, place: this.buildPlace || undefined, workers: this.twoWorkers ? 2 : 1 });
        break;
      case 'place':
        this.buildPlace = (a ?? '') as typeof this.buildPlace;
        break;
      case 'two':
        this.twoWorkers = !this.twoWorkers;
        break;
      case 'cancelbuild':
        this.act({ type: 'cancel_build', building: a });
        break;
      case 'slot':
        this.slot = a as SlotId;
        this.standText = '';
        break;
      case 'part':
        this.picker = this.picker === a ? null : (a as PartKind);
        this.logOpen = false;
        break;
      case 'pick':
        this.pick(a as PartKind, b);
        break;
      case 'confirm':
        this.outcome(m.agents.confirm(Number(a)));
        return;
      case 'cancel':
        this.outcome(m.agents.cancel());
        return;
      case 'preview':
        this.previewChoice = Number(a);
        break;
      case 'mic':
        // recognition is paid too: without funds nothing is recorded
        if (this.voice.state !== 'listening' && !canSpend(m.usage)) this.toast(t('agent.limit'), 'bad');
        else void this.voice.toggle(getLang());
        break;
      case 'log':
        this.logOpen = !this.logOpen;
        this.picker = null;
        break;
      case 'example':
        void this.order(t(`chat.example${a}` as Key), false);
        break;
      case 'stand':
        this.runStand();
        break;
    }
    this.refresh();
  }

  private pick(kind: PartKind, id: string) {
    const m = this.match!;
    const w = m.world;
    const d = cloneDesign(this.currentDesign(w));
    if (kind === 'modules') {
      const mod = id as Design['modules'][number];
      d.modules = d.modules.includes(mod) ? d.modules.filter((x) => x !== mod) : [...d.modules, mod];
    } else (d as unknown as Record<string, string>)[kind] = id;
    this.picker = null;
    const action: Action = { type: 'set_design', slot: this.slot, design: d };
    this.outcome(m.agents.propose([action], `${kind}:${id}`));
  }

  private runStand() {
    const w = this.match!.world;
    const { design } = this.previewDesign(w);
    const rules = designRules(w, 0);
    const seen = [...w.sides[0].intel.values()].sort((a, b) => b.lastSeen - a.lastSeen)[0];
    const enemy: Design = seen?.design ?? { chassis: 'light', armor: 'plate', weapon: 'mg', drive: 'standard', modules: [] };
    const r = standFight(design, enemy, rules);
    const pct = (v: number) => Math.round(v * 100);
    const verdict = r.ownLeft > r.enemyLeft + 0.03 ? t('stand.win', { pct: pct(r.ownLeft) })
      : r.enemyLeft > r.ownLeft + 0.03 ? t('stand.loss', { pct: pct(r.enemyLeft) }) : t('stand.draw');
    this.standText = `${t('stand.title')}. ${t('stand.vs', { design: describeDesign(enemy, getLang()) })}. ${r.own} : ${r.enemy}. ${verdict}`;
  }

  // ------------------------------------------------------------------ rendering

  refresh() {
    const m = this.match;
    if (!m || !this.root.querySelector('#top-left')) return;
    const w = m.world;
    const st = w.sides[0];
    const lang = getLang();
    const spectate = m.mode === 'spectate';

    const res = (icon: string, value: string, title: string, warn = false) =>
      `<span class="res${warn ? ' warn' : ''}" title="${esc(title)}">${icon}<b>${value}</b></span>`;
    const side = (s: 0 | 1) => {
      const x = w.sides[s];
      return res(ICONS.metal, num(x.metal), t('res.metal')) + res(ICONS.comp, num(x.comp), t('res.comp')) +
        res(ICONS.power, `${num(x.powerDemand)}<small>/${num(x.powerSupply)}</small>`, t('res.power'), x.powerRatio < 0.99) +
        (w.crystalsOn ? res(ICONS.crystal, num(x.crystals), t('res.crystals')) : '') +
        res(ICONS.units, `${x.supplyUsed}/${x.supplyCap}`, t('res.units'), x.supplyUsed >= x.supplyCap - 2);
    };
    this.set('top-left', spectate ? `<div class="teal">${side(0)}</div><div class="orange">${side(1)}</div>` : side(0));

    const mm = Math.floor(w.time / 60);
    const ss = String(Math.floor(w.time % 60)).padStart(2, '0');
    const name = m.levelId <= 7 ? t(`level.${m.levelId}.name` as Key) : `${t('level.endless.name')} · ${m.levelId - 7}`;
    this.set('top-center',
      `<div class="title">${m.levelId > 0 ? `<i>${m.levelId}</i> ` : ''}${esc(name)} <span>${mm}:${ss}</span></div>` +
      (m.paused && w.winner === -1 ? `<div class="paused">${esc(t('ui.paused'))}</div>` : '') +
      this.toasts.map((x) => `<div class="toast ${x.kind}">${esc(x.text)}</div>`).join(''));

    const btn = (cmd: string, body: string, title: string, on = false) => `<button data-cmd="${cmd}" title="${esc(title)}" class="${on ? 'on' : ''}">${body}</button>`;
    this.set('top-right',
      btn('pause', m.paused ? ICONS.play : ICONS.pause, t(m.paused ? 'ui.resume' : 'ui.pause'), m.paused) +
      btn('speed', `<b>×${m.speed}</b>`, t('ui.speed')) +
      btn('usage', `${ICONS.coin}<b>${spent(m.usage).toFixed(1)}</b>`, t('ui.coins')) +
      btn('sound', this.audio.muted ? ICONS.mute : ICONS.sound, t('ui.sound')) +
      btn('voiceout', ICONS.voice, t('ui.voiceOut'), this.audio.voiceOut) +
      btn('help', ICONS.help, t('ui.help')) +
      btn('menu', ICONS.menu, t('ui.menu')));

    this.set('side', this.sidePanel(w));
    this.constructorPanel(w, lang);
    this.set('modal', this.modalHtml(w));
  }

  private sidePanel(w: World): string {
    const m = this.match!;
    const st = w.sides[0];
    const lang = getLang();
    const spectate = m.mode === 'spectate';
    const tabs = (['production', 'tactics', 'intel'] as const).map((id) =>
      `<button data-cmd="tab:${id}" class="${this.tab === id ? 'on' : ''}">${esc(t(`panel.${id}` as Key))}</button>`).join('');
    let body = '';
    const stepper = (cmd: string, value: string | number, delta = 1) =>
      `<span class="stepper"><button data-cmd="${cmd}:${-delta}">−</button><b>${value}</b><button data-cmd="${cmd}:${delta}">+</button></span>`;

    if (this.tab === 'production') {
      for (const f of st.factories) {
        const b = f.batch;
        const stats = b ? computeStats(b.design, designRules(w, 0)) : null;
        body += `<div class="factory"><b>${esc(t('prod.factory'))}</b> ` +
          (st.productionPaused ? `<em>${esc(t('prod.paused'))}</em>`
            : b ? `${esc(t('prod.batch'))} ${b.slot} · ${b.done}/${b.size}` : esc(t('prod.none'))) +
          (b ? `<div class="progress"><i style="width:${Math.round(f.progress * 100)}%"></i></div><small>${esc(describeDesign(b.design, lang))} · ${stats!.cost.metal}<u class="m"></u> ${stats!.cost.comp}<u class="c"></u></small>` : '') +
          (f.blocked !== 'none' ? `<em>${esc(t(`prod.blocked.${f.blocked}` as Key))}</em>` : '') + `</div>`;
      }
      if (!spectate) {
        body += `<div class="line"><span>${esc(t('prod.batchSize'))}</span>${stepper('batch', st.batchSize)}</div>`;
        const miners = w.units.filter((u) => u.side === 0 && u.role === 'miner').length;
        body += `<div class="line"><span>${esc(t('prod.miners'))} ${miners}/</span>${stepper('miners', st.minerTarget)}</div>`;
        body += `<div class="line"><span>${esc(t('prod.compTarget'))}</span>${stepper('comp', st.compTarget, 50)}</div>`;
        if (w.crystalsOn) body += `<div class="line"><span>${esc(t('prod.crystalReserve'))}</span>${stepper('crystal', st.crystalReserve, 10)}</div>`;
        const owned = SLOTS.filter((s) => st.designs[s]);
        if (owned.length > 1)
          body += owned.map((s) => {
            const n = st.plan.find((p) => p.slot === s)?.count ?? 0;
            return `<div class="line"><span>${esc(t('slot.label', { slot: s }))}</span><span class="stepper"><button data-cmd="mix:${s}:-1">−</button><b>${n}</b><button data-cmd="mix:${s}:1">+</button></span></div>`;
          }).join('');
        body += `<div class="buttons"><button data-cmd="prodpause">${esc(t(st.productionPaused ? 'prod.resume' : 'prod.pause'))}</button><button data-cmd="restartbatch">${esc(t('prod.restart'))}</button></div>`;

        body += `<h4>${esc(t('panel.buildings'))}</h4><div class="buttons places">` +
          (['', 'base', 'forward', 'north', 'south'] as const).map((p) =>
            `<button data-cmd="place:${p}" class="${this.buildPlace === p ? 'on' : ''}">${p ? esc(t(`build.place.${p}` as Key)) : 'auto'}</button>`).join('') +
          `<button data-cmd="two" class="${this.twoWorkers ? 'on' : ''}">${esc(t('build.twoWorkers'))}</button></div>`;
        const allowed = allowedBuildings(w, 0, getLevel(w.levelId).buildable);
        body += `<div class="builds">` + allowed.map((type: BuildingType) => {
          const d = BUILDINGS[type];
          const err = buildError(w, 0, type, this.buildPlace || undefined, allowed);
          return `<button data-cmd="build:${type}" class="${err ? 'dim' : ''}" title="${esc(err ? tk('build.err', err) : '')}">
            <b>${esc(tk('bld', type))}</b><small>${d.metal}<u class="m"></u>${d.comp ? ` ${d.comp}<u class="c"></u>` : ''}${w.crystalsOn && d.crystals ? ` ${d.crystals}<u class="x"></u>` : ''}</small></button>`;
        }).join('') + `</div>`;
        for (const b of w.buildings.filter((b) => b.side === 0 && b.progress < 1))
          body += `<div class="factory"><b>${esc(tk('bld', b.type))}</b> ${esc(t('build.frame'))} ${Math.round(b.progress * 100)}%
            <div class="progress"><i style="width:${Math.round(b.progress * 100)}%"></i></div>
            <button data-cmd="cancelbuild:${b.type}">${esc(t('build.cancel'))}</button></div>`;
      }
    } else if (this.tab === 'tactics') {
      const tac = st.tactics;
      const group = (key: string, label: string, values: [string, string][], current: string) =>
        `<div class="group"><span>${esc(label)}</span><div class="buttons">${values.map(([v, text]) =>
          `<button data-cmd="tactic:${key}:${v}" class="${v === current ? 'on' : ''}" ${spectate ? 'disabled' : ''}>${esc(text)}</button>`).join('')}</div></div>`;
      body += group('stance', t('tactic.stance'), STANCES.map((v) => [v, tk('stance', v)]), tac.stance);
      body += group('route', t('tactic.route'), ROUTES.map((v) => [v, tk('route', v)]), tac.route);
      body += group('formation', t('tactic.formation'), FORMATIONS.map((v) => [v, tk('formation', v)]), tac.formation);
      body += group('range', t('tactic.range'), RANGES.map((v) => [v, tk('range', v)]), tac.range);
      body += group('focus', t('tactic.focus'), FOCUSES.map((v) => [v, tk('focus', v)]), tac.focus);
      body += group('retreatHp', t('tactic.retreatHp'), [['0', t('retreat.off')], ['0.25', '25%'], ['0.4', '40%']], String(tac.retreatHp));
      body += group('waveSize', t('tactic.waveSize'), ['1', '6', '12', '20', '30'].map((v) => [v, v]), String(tac.waveSize));
      body += group('escort', t('tactic.escort'), [['1', '✓'], ['0', '✗']], tac.escort ? '1' : '0');
    } else if (this.tab === 'intel') {
      const seen = [...st.intel.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 8);
      body += seen.length
        ? seen.map((e) => `<div class="factory"><small>${esc(describeDesign(e.design, lang))}</small><br><b>${esc(t('intel.seen', { count: e.count, ago: Math.round(w.time - e.lastSeen) }))}</b></div>`).join('')
        : `<div class="factory">${esc(t('intel.none'))}</div>`;
      if (st.radarIntel)
        body += `<div class="factory">${esc(t('intel.radar', { army: st.radarIntel.army, design: st.radarIntel.building ? describeDesign(st.radarIntel.building, lang) : '—' }))}</div>`;
    }
    return `<div class="tabs">${tabs}</div>${this.tab ? `<div class="panel body">${body}</div>` : ''}`;
  }

  private bars(stats: Stats, before: Stats | null): string {
    const scale = {
      armor: (s: Stats) => Math.log(effectiveFront(s) / 70) / Math.log(1700 / 70),
      power: (s: Stats) => Math.log(firepower(s) * (0.6 + s.range / 30) / 9) / Math.log(120 / 9),
      speed: (s: Stats) => s.speed / 9,
    };
    return (['armor', 'power', 'speed'] as const).map((k) => {
      const v = Math.max(0.05, Math.min(1, scale[k](stats)));
      const old = before ? Math.max(0.05, Math.min(1, scale[k](before))) : v;
      const segs = [0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, v * 5 - i));
        const ghost = Math.max(0, Math.min(1, old * 5 - i));
        const delta = ghost > fill ? `<s class="loss" style="width:${ghost * 100}%"></s>` : '';
        const gain = fill > ghost ? `<s class="gain" style="left:${ghost * 100}%;width:${(fill - ghost) * 100}%"></s>` : '';
        return `<span>${delta}<i style="width:${Math.min(fill, ghost) * 100}%"></i>${gain}</span>`;
      }).join('');
      return `<label>${esc(t(`stat.${k}` as Key))}</label><div class="bar">${segs}</div>`;
    }).join('');
  }

  private compare(w: World, before: Design, after: Design): string {
    const rules = designRules(w, 0);
    const a = computeStats(before, rules);
    const b = computeStats(after, rules);
    const cost = (s: Stats) => `${s.cost.metal}<u class="m"></u> ${s.cost.comp}<u class="c"></u>${s.cost.crystals ? ` ${s.cost.crystals}<u class="x"></u>` : ''}`;
    const row = (label: Key, x: string | number, y: string | number, better: number) =>
      x === y ? '' : `<tr><td>${esc(t(label))}</td><td>${x}</td><td>→</td><td class="${better > 0 ? 'good' : better < 0 ? 'bad' : ''}">${y}</td></tr>`;
    return `<table>${row('stat.cost', cost(a), cost(b), costValue(a) - costValue(b))}${row('stat.time', a.buildSec, b.buildSec, a.buildSec - b.buildSec)}
      ${row('stat.hp', a.hp, b.hp, b.hp - a.hp)}${row('stat.front', `${a.armorFront}/${a.armorSide}/${a.armorRear}`, `${b.armorFront}/${b.armorSide}/${b.armorRear}`, b.armorFront - a.armorFront)}
      ${row('stat.speed', a.speed, b.speed, b.speed - a.speed)}${row('stat.range', a.range, b.range, b.range - a.range)}
      ${row('stat.dps', a.dps, b.dps, b.dps - a.dps)}${row('stat.pierce', a.pierce, b.pierce, b.pierce - a.pierce)}</table>`;
  }

  private constructorPanel(w: World, lang: ReturnType<typeof getLang>) {
    const m = this.match!;
    const st = w.sides[0];
    const { design, before, pending } = this.previewDesign(w);
    const rules = designRules(w, 0);
    const stats = computeStats(design, rules);
    const old = pending ? computeStats(before, rules) : null;
    this.set('slots', SLOTS.filter((s) => st.designs[s] || s === 'B' || s === this.slot).map((s) =>
      `<button data-cmd="slot:${s}" class="${this.slot === s ? 'on' : ''}${st.designs[s] ? '' : ' empty'}" title="${esc(st.designs[s] ? describeDesign(st.designs[s]!, lang) : t('slot.new'))}">${s}${st.plan.some((p) => p.slot === s) ? '<i></i>' : ''}</button>`).join(''));
    this.set('bars', this.bars(stats, old) +
      `<div class="cost">${stats.cost.metal}<u class="m"></u> ${stats.cost.comp}<u class="c"></u>${stats.cost.crystals ? ` ${stats.cost.crystals}<u class="x"></u>` : ''} · ${stats.buildSec}s · ${stats.range}⌖</div>` +
      `<div class="desc">${esc(describeDesign(design, lang))}</div>`);

    this.set('bubble', this.voice.state === 'listening' ? `<em>${esc(t('chat.listening'))}</em>`
      : this.voice.state === 'recognizing' ? `<em>${esc(t('chat.recognizing'))}</em>`
        : this.busy ? `<em>${esc(t('chat.thinking'))}</em>`
          : this.heard ? esc(this.heard) : `<em>${esc(t('chat.mic'))}</em>`);
    this.root.querySelector('#mic')?.classList.toggle('on', this.voice.state === 'listening');

    // proposal / reply bubble above the panel
    const prop = m.agents.pending;
    let box = '';
    if (this.standText || this.lastReply || prop) {
      box += `<div class="panel speech ${this.speaker}"><b>${esc(t(`agent.${this.speaker}` as Key))}</b>`;
      box += `<p>${esc(this.lastReply).replace(/\n/g, '<br>')}</p>`;
      if (prop) {
        const choice = prop.choices[this.previewChoice];
        if (pending) box += this.compare(w, before, design);
        else if (choice) box += `<p class="list">${choice.actions.map((a) => esc(describeAction(a, a.type === 'set_design' ? resolveDesign(w, 0, a.slot, a.design) : null, lang))).join('<br>')}</p>`;
        if (prop.choices.length > 1) {
          box += `<div class="buttons">${prop.choices.map((c, i) => `<button data-cmd="preview:${i}" class="${i === this.previewChoice ? 'on' : ''}">${esc(t('agent.option', { n: i + 1, text: c.label }))}</button>`).join('')}</div>`;
        }
        const invalid = pending && validateDesign(design, rules).length > 0;
        box += `<div class="buttons"><button class="confirm" data-cmd="confirm:${this.previewChoice}" ${invalid ? 'disabled' : ''}>${ICONS.check}${esc(t('chat.confirm'))}</button><button class="cancel" data-cmd="cancel">${ICONS.close}${esc(t('chat.cancel'))}</button></div>`;
      }
      if (this.standText) box += `<p class="stand">${esc(this.standText)}</p>`;
      if (!prop && !this.heard && m.mode !== 'spectate')
        box += `<div class="examples">${[1, 2, 3].map((i) => `<button data-cmd="example:${i}">${esc(t(`chat.example${i}` as Key))}</button>`).join('')}</div>`;
      box += `</div>`;
    }
    this.set('proposal', m.mode === 'spectate' || this.picker || this.logOpen ? '' : box);

    this.set('log', this.logOpen ? `<div class="panel speech"><b>${esc(t('chat.history'))}</b>${m.agents.log.slice(-14).map((x) =>
      `<p class="${x.from}"><i>${x.from === 'player' ? '›' : x.from === 'system' ? '!' : esc(t(`agent.${x.from}` as Key))}</i> ${esc(x.text)}</p>`).join('')}</div>` : '');

    this.set('parts',
      (['armor', 'weapon', 'drive', 'modules'] as const).map((k) => {
        const icon = k === 'modules' ? ICONS.module : ICONS[k];
        const title = k === 'modules' ? t('part.modules') : `${t(`part.${k}` as Key)}: ${tk(k, design[k])}`;
        return `<button data-cmd="part:${k}" class="${this.picker === k ? 'on' : ''}" title="${esc(title)}">${icon}</button>`;
      }).join('') +
      `<button data-cmd="part:chassis" class="${this.picker === 'chassis' ? 'on' : ''}" title="${esc(`${t('part.chassis')}: ${tk('chassis', design.chassis)}`)}">${ICONS.units}</button>` +
      `<button data-cmd="stand" title="${esc(t('stand.title') + '. ' + t('stand.text'))}">${ICONS.flask}</button>` +
      `<button data-cmd="collapse" title="${esc(t('ui.close'))}">▾</button>`);

    let pickerHtml = '';
    if (this.picker && m.mode !== 'spectate') {
      const kind = this.picker;
      const ids: string[] = kind === 'chassis' ? CHASSIS_IDS : kind === 'armor' ? ARMOR_IDS : kind === 'weapon' ? WEAPON_IDS : kind === 'drive' ? DRIVE_IDS : MODULE_IDS;
      const prefix = kind === 'modules' ? 'module' : kind;
      pickerHtml = `<div class="panel speech"><b>${esc(t(`part.${kind}` as Key))}</b><div class="choices">` + ids.map((id) => {
        const cur = this.currentDesign(w);
        const d = cloneDesign(cur);
        let active: boolean;
        if (kind === 'modules') {
          const mod = id as Design['modules'][number];
          active = d.modules.includes(mod);
          d.modules = active ? d.modules.filter((x) => x !== mod) : [...d.modules, mod];
        } else {
          active = d[kind] === id;
          (d as unknown as Record<string, string>)[kind] = id;
        }
        const tier2 = (kind === 'armor' && ARMOR[id as Design['armor']].tier === 2) || (kind === 'weapon' && WEAPONS[id as Design['weapon']].tier === 2);
        if (tier2 && !rules.tier2) return '';
        const problems = validateDesign(d, rules);
        const s = computeStats(d, rules);
        const why = problems.length ? tk('problem', problems[0].code).replace(/\{.*?\}/g, '…') : '';
        const info = problems.length ? why : `${s.cost.metal}+${s.cost.comp} · ♥${s.hp} · ${s.speed}→ · ${s.range}⌖`;
        return `<button data-cmd="pick:${kind}:${id}" class="${active ? 'on' : ''}" ${problems.length ? 'disabled' : ''}><b>${esc(tk(prefix, id))}</b><small>${esc(info)}</small></button>`;
      }).join('') + `</div></div>`;
    }
    this.set('picker', pickerHtml);
  }

  private modalHtml(w: World): string {
    const m = this.match!;
    const head = (title: string) => `<header><h2>${esc(title)}</h2><button data-cmd="close">${ICONS.close}</button></header>`;
    if (this.modal === 'help') return `<div class="dialog panel">${head(t('help.title'))}<p class="pre">${esc(t('help.body'))}</p></div>`;
    if (this.modal === 'usage') {
      const u = m.usage;
      const rows = (['engineer', 'commander', 'asr', 'tts'] as Service[]).map((s) => {
        const x = u.meters[s];
        const volume = s === 'asr' || s === 'tts' ? t('usage.seconds', { n: x.seconds.toFixed(1) }) : t('usage.tokens', { in: x.inputTokens, out: x.outputTokens });
        return `<tr><td>${esc(t(`usage.${s}` as Key))}</td><td>${x.calls}</td><td>${esc(volume)}</td><td>${x.calls ? Math.round(x.latencyMs / x.calls) : '—'}</td><td>${x.coins.toFixed(2)}</td></tr>`;
      }).join('');
      return `<div class="dialog panel">${head(t('usage.title'))}
        <div class="summary"><span>${esc(t('usage.balance'))}: <b>${u.balance.toFixed(1)}</b></span><span>${esc(t('usage.match'))}: <b>${spent(u).toFixed(2)}</b> (${totalCalls(u)})</span>
        <span>${esc(t('usage.limit'))}: <span class="stepper"><button data-cmd="limit:-10">−</button><b>${u.limit}</b><button data-cmd="limit:10">+</button></span></span></div>
        <table><tr><th>${esc(t('usage.service'))}</th><th>${esc(t('usage.calls'))}</th><th>${esc(t('usage.volume'))}</th><th>${esc(t('usage.latency'))}</th><th>${esc(t('usage.cost'))}</th></tr>${rows}</table>
        <div class="buttons"><button data-cmd="autonomy" class="${m.agents.autonomy ? 'on' : ''}">${esc(t('usage.autonomy'))}: ${m.agents.autonomy ? '✓' : '✗'}</button></div>
        <p><small>${esc(t('usage.note'))}</small></p></div>`;
    }
    if (w.winner !== -1) return this.endHtml(w);
    return '';
  }

  private endHtml(w: World): string {
    const m = this.match!;
    const spectate = m.mode === 'spectate';
    const won = w.winner === 0;
    const s = w.sides[0].stats;
    const e = w.sides[1].stats;
    const weaponName = (id: string) => (id === 'turret' ? tk('bld', 'turret') : id === 'arty' ? tk('bld', 'arty') : tk('weapon', id));
    const share = (map: Partial<Record<string, number>>) => {
      const total = Object.values(map).reduce((a, b) => a! + b!, 0) || 1;
      return Object.entries(map).sort((a, b) => b[1]! - a[1]!).slice(0, 3).map(([k, v]) => `${weaponName(k)} ${Math.round((v! / total!) * 100)}%`).join(', ') || '—';
    };
    const top = Object.entries(s.takenBy).sort((a, b) => b[1]! - a[1]!)[0]?.[0];
    const advice: Key | null = won ? null : e.produced > s.produced * 1.35 ? 'end.advice.economy'
      : top === 'long' ? 'end.advice.long' : top === 'mg' ? 'end.advice.mg' : top === 'mortar' || top === 'arty' ? 'end.advice.mortar'
        : top === 'turret' ? 'end.advice.turret' : top === 'plasma' ? 'end.advice.plasma' : top === 'rail' ? 'end.advice.rail' : 'end.advice.cannon';
    const stat = (label: Key, a: number, b: number) => `<tr><td>${esc(t(label))}</td><td class="teal">${num(a)}</td><td class="orange">${num(b)}</td></tr>`;
    return `<div class="dialog panel end ${won ? 'won' : 'lost'}"><header><h2>${esc(spectate ? t(won ? 'end.side0' : 'end.side1') : t(won ? 'end.victory' : 'end.defeat'))}</h2></header>
      <h4>${esc(t('end.why'))}</h4>
      <table>${stat('end.produced', s.produced, e.produced)}${stat('end.lost', s.lost, e.lost)}${stat('end.kills', s.kills, e.kills)}${stat('end.miners', s.minersLost, e.minersLost)}${stat('end.mined', s.metalMined, e.metalMined)}${stat('end.salvaged', s.metalSalvaged, e.metalSalvaged)}</table>
      <p>${esc(t('end.takenBy', { list: share(s.takenBy) }))}<br>${esc(t('end.dealtBy', { list: share(s.dealtBy) }))}</p>
      ${advice ? `<p class="advice">${esc(t(advice))}</p>` : ''}
      <div class="buttons">${won && m.mode === 'campaign' ? `<button class="confirm" data-cmd="next">${esc(t('end.next'))}</button>` : ''}<button data-cmd="retry">${esc(t('end.retry'))}</button><button data-cmd="menu">${esc(t('end.menu'))}</button></div></div>`;
  }

  // ------------------------------------------------------------------ per frame

  private noticeText(n: Notice): string {
    const data: Record<string, string | number> = { ...n.data };
    if (data.building) data.building = tk('bld', String(data.building));
    return t(`notice.${n.code}` as Key, data);
  }

  frame(dt: number) {
    const m = this.match;
    if (!m) return;
    this.time += dt;
    const w = m.world;
    // new notices become toasts
    const mine = w.notices.filter((n) => n.t > this.noticeAt && (n.side === 0));
    if (mine.length) {
      this.noticeAt = mine[mine.length - 1].t;
      for (const n of mine) {
        if (n.code === 'batchStarted') continue;
        const bad = ['minersAttacked', 'baseAttacked', 'buildingLost', 'powerLow', 'noResources'].includes(n.code);
        if (m.mode !== 'spectate') this.toast(this.noticeText(n), bad ? 'bad' : 'info');
      }
    }
    // say in advance that AI requests are about to run out
    const left = Math.min(m.usage.limit - spent(m.usage), m.usage.balance);
    const low = canSpend(m.usage) && left < Math.max(5, m.usage.limit * 0.1);
    if (low && !this.lowFunds && m.mode !== 'spectate') this.toast(t('agent.limitNear', { left: left.toFixed(1) }), 'bad');
    this.lowFunds = low;
    this.toasts = this.toasts.filter((x) => x.until > this.time);
    this.refreshIn -= dt;
    if (this.refreshIn <= 0) {
      this.refreshIn = 0.2;
      this.refresh();
    }
    this.animate();
  }

  private animate() {
    const m = this.match!;
    const w = m.world;
    const portrait = this.root.querySelector<HTMLCanvasElement>('#portrait');
    if (!portrait) return;
    const state = this.voice.state === 'listening' ? 'listening' : this.busy || this.voice.state === 'recognizing' ? 'thinking' : this.time < this.talkUntil ? 'talking' : 'idle';
    drawPortrait(portrait, this.time, state, this.speaker);

    const wave = this.root.querySelector<HTMLCanvasElement>('#wave')!;
    const g = wave.getContext('2d')!;
    g.clearRect(0, 0, wave.width, wave.height);
    const levels = this.voice.spectrum();
    g.fillStyle = this.voice.state === 'listening' ? '#6ff1ff' : '#2f7f95';
    for (let i = 0; i < 15; i++) {
      const talking = state === 'talking' ? Math.abs(Math.sin(this.time * 11 + i)) * 0.5 : 0;
      const h = 4 + Math.max(levels[i], talking) * 46 + (i % 3) * 2;
      g.fillRect(4 + i * 8, (wave.height - h) / 2, 4, h);
    }

    const preview = this.root.querySelector<HTMLCanvasElement>('#preview')!;
    const p = preview.getContext('2d')!;
    p.clearRect(0, 0, preview.width, preview.height);
    const { design } = this.previewDesign(w);
    const angle = 0.35 + Math.sin(this.time * 0.5) * 0.7;
    const spec = robotHull(design, PALETTES[0], 0);
    const turret = transform(turretModel(design, PALETTES[0]), 0, [spec.mount[0], 0, spec.mount[1]], spec.turretScale)
      .map((x) => ({ ...x, layer: x.layer + 10 }));
    const size = design.chassis === 'heavy' ? 50 : design.chassis === 'medium' ? 62 : 76;
    p.save();
    p.translate(preview.width * 0.46, preview.height * (design.chassis === 'medium' ? 0.82 : 0.66));
    p.fillStyle = 'rgba(111,241,255,0.12)';
    p.beginPath();
    p.ellipse(0, design.chassis === 'medium' ? 4 : 12, preview.width * 0.34, preview.height * 0.16, 0, 0, 7);
    p.fill();
    drawModel(p, transform([...spec.model, ...turret], angle), size);
    p.restore();
  }

  /** hover card with what a machine or building is made of */
  tooltip(px: number, py: number) {
    const el = this.root.querySelector<HTMLElement>('#tooltip');
    const m = this.match;
    if (!el || !m) return;
    const e = m.world.byId.get(this.renderer.hoverId);
    if (!e) {
      el.style.display = 'none';
      return;
    }
    const lang = getLang();
    let text: string;
    if (e.kind === 'building') text = `<b>${esc(tk('bld', e.type))}</b><small>♥ ${Math.ceil(e.hp)}/${e.maxHp}${e.progress < 1 ? ` · ${Math.round(e.progress * 100)}%` : ''}</small>`;
    else if (e.design) text = `<b>${esc(e.slot && e.side === 0 ? t('slot.label', { slot: e.slot }) : tk('chassis', e.design.chassis))}</b><small>${esc(describeDesign(e.design, lang))}<br>♥ ${Math.ceil(e.hp)}/${e.stats.hp} · ${e.stats.speed}→ · ${e.stats.range}⌖</small>`;
    else text = `<b>${esc(t('prod.miners'))}</b><small>♥ ${Math.ceil(e.hp)}/${e.stats.hp}</small>`;
    el.innerHTML = text;
    el.style.display = 'block';
    el.style.left = `${Math.min(window.innerWidth - 240, px + 16)}px`;
    el.style.top = `${Math.min(window.innerHeight - 90, py + 16)}px`;
  }
}

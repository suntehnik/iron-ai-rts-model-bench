// Turns engine facts into short confirmations in the player's language.
import { t, tk } from '../i18n/index.ts';
import type { Lang } from '../i18n/index.ts';
import type { Action, ActionError } from '../sim/actions.ts';
import { computeStats } from '../sim/design.ts';
import type { Design, DesignRules, Problem, Stats } from '../sim/design.ts';
import { costValue, effectiveFront } from '../sim/solver.ts';

export function describeDesign(d: Design, lang: Lang): string {
  const parts = [tk('chassis', d.chassis, lang), tk('armor', d.armor, lang), tk('weapon', d.weapon, lang)];
  if (d.drive !== 'standard') parts.push(tk('drive', d.drive, lang));
  for (const m of d.modules) parts.push(tk('module', m, lang));
  return parts.join(', ');
}

export function describeProblem(p: Problem, lang: Lang): string {
  const params: Record<string, string | number> = {};
  if ('value' in p) Object.assign(params, { value: Math.round(p.value * 10) / 10, max: p.max });
  if (p.code === 'unknownPart') params.part = p.part;
  return t(`problem.${p.code}`, params, lang);
}

export function describeError(e: ActionError, lang: Lang): string {
  switch (e.code) {
    case 'design':
      return e.problems.map((p) => describeProblem(p, lang)).join('; ');
    case 'build':
      return `${tk('bld', e.building, lang)}: ${tk('build.err', e.reason, lang)}`;
    case 'schema':
      return e.detail;
    case 'noSlot':
      return t('slot.label', { slot: e.slot }, lang) + ' ?';
    case 'nothingToCancel':
      return t('chat.nothingPending', undefined, lang);
  }
}

export function describeAction(a: Action, design: Design | null, lang: Lang): string {
  switch (a.type) {
    case 'set_design':
      return t('act.design', { slot: a.slot, design: describeDesign(design!, lang) }, lang);
    case 'set_production':
      return t('act.plan', { plan: a.plan.map((e) => `${e.slot}×${e.count}`).join(' + ') }, lang);
    case 'set_batch_size':
      return t('act.batchSize', { n: a.size }, lang);
    case 'pause_production':
      return t(a.paused ? 'act.pause' : 'act.unpause', undefined, lang);
    case 'restart_batch':
      return t('act.restart', undefined, lang);
    case 'set_miners':
      return t('act.miners', { n: a.count }, lang);
    case 'build':
      return t('act.build', { building: tk('bld', a.building, lang), place: a.place ? tk('build.place', a.place, lang) : '' }, lang).trim();
    case 'cancel_build':
      return t('act.cancelBuild', undefined, lang);
    case 'set_component_target':
      return t('act.compTarget', { n: a.amount }, lang);
    case 'set_crystal_reserve':
      return t('act.crystalReserve', { n: a.amount }, lang);
    case 'set_tactics': {
      const out: string[] = [];
      const add = (label: string, value: string) => out.push(`${label}: ${value}`);
      if (a.slot && a.slot !== 'all') out.push(t('slot.label', { slot: a.slot }, lang));
      if (a.stance) add(t('tactic.stance', undefined, lang), tk('stance', a.stance, lang));
      if (a.route) add(t('tactic.route', undefined, lang), tk('route', a.route, lang));
      if (a.formation) add(t('tactic.formation', undefined, lang), tk('formation', a.formation, lang));
      if (a.range) add(t('tactic.range', undefined, lang), tk('range', a.range, lang));
      if (a.focus) add(t('tactic.focus', undefined, lang), tk('focus', a.focus, lang));
      if (a.retreatHp !== undefined) add(t('tactic.retreatHp', undefined, lang), a.retreatHp ? `${Math.round(a.retreatHp * 100)}%` : t('retreat.off', undefined, lang));
      if (a.waveSize !== undefined) add(t('tactic.waveSize', undefined, lang), String(a.waveSize));
      if (a.escort !== undefined) add(t('tactic.escort', undefined, lang), a.escort ? '✓' : '✗');
      return out.join(', ').toLowerCase();
    }
  }
}

const pctChange = (from: number, to: number) => Math.round((to / from - 1) * 100);

/** The trade-offs of a new design in one breath. */
export function consequences(before: Design, after: Design, rules: DesignRules, lang: Lang): string[] {
  const a: Stats = computeStats(before, rules);
  const b: Stats = computeStats(after, rules);
  const out: string[] = [];
  const front = pctChange(effectiveFront(a), effectiveFront(b));
  if (front >= 10) out.push(t('agent.consequence.frontUp', { pct: front }, lang));
  if (b.range > a.range) out.push(t('agent.consequence.rangeUp', { from: a.range, to: b.range }, lang));
  if (b.range < a.range) out.push(t('agent.consequence.rangeDown', { from: a.range, to: b.range }, lang));
  if (b.speed < a.speed * 0.95) out.push(t('agent.consequence.slower', { from: a.speed, to: b.speed }, lang));
  if (b.speed > a.speed * 1.05) out.push(t('agent.consequence.faster', { from: a.speed, to: b.speed }, lang));
  const cost = pctChange(costValue(a), costValue(b));
  if (cost > 1) out.push(t('agent.consequence.costUp', { pct: cost }, lang));
  if (cost < -1) out.push(t('agent.consequence.costDown', { pct: -cost }, lang));
  if (b.fireRate < 0.99) out.push(t('agent.consequence.heat', { pct: Math.round(b.fireRate * 100) }, lang));
  if (b.deploy && !a.deploy) out.push(t('agent.consequence.stop', undefined, lang));
  if (b.indirect && !a.indirect) out.push(t('agent.consequence.indirect', undefined, lang));
  return out;
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

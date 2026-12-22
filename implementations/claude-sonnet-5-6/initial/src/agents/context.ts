// The short context an agent gets (brief §10): role, order, allowed actions, a compact state
// and a few recent events. No match history, no per-frame telemetry, nothing unseen by fog.
import { t } from '../i18n/index.ts';
import type { Lang, Key } from '../i18n/index.ts';
import { computeStats } from '../sim/design.ts';
import type { Design } from '../sim/design.ts';
import { ARMOR, CHASSIS, DRIVES, MODULES, WEAPONS } from '../sim/parts.ts';
import { getLevel } from '../sim/levels.ts';
import { BUILDINGS } from '../sim/buildings.ts';
import { allowedBuildings } from '../sim/actions.ts';
import { designRules } from '../sim/world.ts';
import type { Side, World } from '../sim/types.ts';

export type Role = 'engineer' | 'commander';

const MAP_LINE: Record<string, [string, string]> = {
  flat: ['открытое поле без препятствий', 'open field, no obstacles'],
  groves: ['рощи по краям, центр открыт', 'groves on the edges, open centre'],
  lanes: ['лес делит центр на три коридора', 'forest splits the centre into three corridors'],
  swamp: ['топь в центре замедляет (×0.5, тяжёлые ×0.4)', 'central swamp slows (×0.5, heavy ×0.4)'],
  thicket: ['густой лес, кристаллы в центре', 'dense forest, crystals in the centre'],
  gorge: ['скалы в центре, база врага за лесной стеной с одними воротами', 'rock ridges, enemy base behind a forest wall with one gate'],
  fortress: ['лесная стена перед базой врага с двумя проходами', 'forest wall with two gaps before the enemy base'],
  frontier: ['асимметричная карта, наша половина заболочена', 'lopsided map, our half is boggy'],
  random: ['случайный лес, скалы и топь', 'random forest, rocks and swamp'],
};

export function catalogue(w: World, side: Side): string {
  const rules = designRules(w, side);
  const c = rules.crystals;
  const line = (id: string, f: Record<string, number | string>) => `${id}{${Object.entries(f).map(([k, v]) => `${k}:${v}`).join(',')}}`;
  const tierOk = (tier: number) => tier === 1 || (rules.tier2 && (!rules.needLab || rules.hasLab));
  return [
    'chassis: ' + rules.allowedChassis.map((id) => {
      const d = CHASSIS[id];
      return line(id, { hp: d.hp, mass: d.mass, maxMass: d.maxMass, vol: d.volume, pwr: d.power, cool: d.cooling, stab: d.stability, m: d.metal, k: d.comp, ...(c && d.crystals ? { x: d.crystals } : {}) });
    }).join(' '),
    'armor: ' + Object.entries(ARMOR).filter(([, d]) => tierOk(d.tier)).map(([id, d]) =>
      line(id, { f: d.front, s: d.side, r: d.rear, hp: `+${Math.round(d.hpBonus * 100)}%`, mass: d.mass, vol: d.volume, m: d.metal })).join(' '),
    'weapon: ' + Object.entries(WEAPONS).filter(([, d]) => tierOk(d.tier)).map(([id, d]) =>
      line(id, { rng: d.range, dmg: d.damage, iv: d.interval, pierce: d.pierce, mass: d.mass, vol: d.volume, pwr: d.power, heat: d.heat, stab: d.recoil, m: d.metal, k: d.comp })).join(' '),
    'drive: ' + Object.entries(DRIVES).map(([id, d]) => line(id, { thrust: d.thrust, mass: d.mass, vol: d.volume, pwr: d.power, heat: d.heat, k: d.comp })).join(' '),
    'module(max 2): ' + Object.entries(MODULES).map(([id, d]) => line(id, { mass: d.mass, vol: d.volume, pwr: d.power, addPwr: d.addPower, addCool: d.addCooling, k: d.comp })).join(' '),
  ].join('\n');
}

function designLine(w: World, side: Side, d: Design): string {
  const s = computeStats(d, designRules(w, side));
  return `${d.chassis}/${d.armor}/${d.weapon}/${d.drive}/${d.modules.join('+') || '-'} hp=${s.hp} spd=${s.speed} rng=${s.range} dps=${s.dps} cost=${s.cost.metal}m+${s.cost.comp}k${s.cost.crystals ? `+${s.cost.crystals}x` : ''}`;
}

export function buildContext(w: World, side: Side, role: Role, lang: Lang): string {
  const st = w.sides[side];
  const level = getLevel(w.levelId);
  const ru = lang === 'ru';
  const lines: string[] = [];
  const army = new Map<string, number>();
  for (const u of w.units)
    if (u.side === side && u.role === 'combat' && u.design) {
      const k = `${u.design.chassis}/${u.design.armor}/${u.design.weapon}`;
      army.set(k, (army.get(k) ?? 0) + 1);
    }
  lines.push(`map: ${MAP_LINE[level.map][ru ? 0 : 1]}`);
  lines.push(`t=${Math.round(w.time)}s metal=${Math.floor(st.metal)} components=${Math.floor(st.comp)}${w.crystalsOn ? ` crystals=${Math.floor(st.crystals)}` : ''} power=${st.powerDemand}/${st.powerSupply} units=${st.supplyUsed}/${st.supplyCap}`);
  for (const [slot, d] of Object.entries(st.designs)) lines.push(`design ${slot}: ${designLine(w, side, d!)}`);
  lines.push(`production: ${st.plan.map((e) => `${e.slot}x${e.count}`).join(',')}${st.productionPaused ? ' paused' : ''} miners=${w.units.filter((u) => u.side === side && u.role === 'miner').length}/${st.minerTarget}`);
  lines.push(`army: ${[...army].map(([k, n]) => `${n}x ${k}`).join(', ') || 'none'}`);
  const seen = [...st.intel.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 5)
    .map((e) => `${e.count}x ${e.design.chassis}/${e.design.armor}/${e.design.weapon}/${e.design.drive} (${Math.round(w.time - e.lastSeen)}s ago)`);
  lines.push(`enemy seen: ${seen.join('; ') || 'nothing yet'}`);
  if (st.radarIntel) lines.push(`radar: enemy army=${st.radarIntel.army}, factory builds ${st.radarIntel.building ? designLine(w, side, st.radarIntel.building) : '?'}`);
  const tac = st.tactics;
  lines.push(`tactics: stance=${tac.stance} route=${tac.route} formation=${tac.formation} range=${tac.range} focus=${tac.focus} retreatHp=${tac.retreatHp} wave=${tac.waveSize} escort=${tac.escort}`);
  const own = w.buildings.filter((b) => b.side === side).map((b) => (b.progress < 1 ? `${b.type}(${Math.round(b.progress * 100)}%)` : b.type));
  lines.push(`buildings: ${own.join(',')}`);
  const events = w.notices.filter((n) => n.side === side).slice(-5).map((n) => `${Math.round(n.t)}s ${n.code}`);
  if (events.length) lines.push(`recent: ${events.join('; ')}`);
  if (level.doctrine !== 'none' && side === 1) lines.push(`doctrine: ${level.doctrine}`);
  if (role === 'engineer') {
    lines.push('CATALOGUE (m=metal, k=components, x=crystals)');
    lines.push(catalogue(w, side));
    lines.push(`can build: ${allowedBuildings(w, side, level.buildable).map((b) => `${b}(${BUILDINGS[b].metal}m${BUILDINGS[b].comp ? `+${BUILDINGS[b].comp}k` : ''})`).join(' ')}`);
  }
  return lines.join('\n');
}

const ACTIONS: Record<Role, string> = {
  engineer: `{"type":"set_design","slot":"A|B|C","design":{"chassis?","armor?","weapon?","drive?","modules?":[]}}
{"type":"set_production","plan":[{"slot":"A","count":5}]}
{"type":"set_batch_size","size":1-20} {"type":"pause_production","paused":true|false} {"type":"restart_batch"}
{"type":"set_miners","count":1-12} {"type":"set_component_target","amount":0-1000} {"type":"set_crystal_reserve","amount":0-1000}
{"type":"build","building":"factory|power|turret|dock|radar|dropoff|lab|arty","place":"base|forward|north|south","workers":1|2}
{"type":"cancel_build","building?"}`,
  commander: `{"type":"set_tactics","slot?":"all|A|B|C","stance?":"advance|hold|defend|retreat","route?":"center|north|south|split","formation?":"line|wedge|column|loose","range?":"auto|kite|close","focus?":"nearest|weakest|heavy|light|ranged|miners|buildings","retreatHp?":0-0.7,"waveSize?":1-40,"escort?":true|false}`,
};

export function systemPrompt(role: Role, lang: Lang): string {
  const name = t(`agent.${role}` as Key, undefined, lang);
  const reply = lang === 'ru' ? 'по-русски' : lang === 'it' ? 'in italiano' : 'in English';
  if (lang === 'ru')
    return `Ты ${name} в стратегии реального времени. Превращай приказ игрока в действия из списка. Выбирай только детали из каталога; характеристики, цены и правила считает движок, бонусы назначать нельзя. Соблюдай физические лимиты (масса, объём, питание, устойчивость) и бюджет, названный игроком. Если требования противоречат друг другу, дай options с конкретными компромиссами. Ответь ${reply} одним-двумя предложениями.
Ответ строго JSON: {"reply":"...","actions":[...],"max_cost_increase_pct":число?,"options":[{"label":"...","actions":[...]}]?}
Действия:
${ACTIONS[role]}`;
  return `You are the ${role} in a real-time strategy game. Turn the player's order into actions from the list. Pick only catalogue parts; the engine computes stats, prices and rules, you cannot grant bonuses. Respect physical limits (mass, volume, energy, stability) and any budget the player states. If wishes conflict, offer options with concrete compromises. Answer ${reply} in one or two sentences.
Reply with strict JSON: {"reply":"...","actions":[...],"max_cost_increase_pct":number?,"options":[{"label":"...","actions":[...]}]?}
Actions:
${ACTIONS[role]}`;
}

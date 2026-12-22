import { BUILDINGS, PARTS, SLOTS, type Design, type PartBase, type Weapon } from '../sim/catalog.ts';
import { computeStats } from '../sim/design.ts';
import type { AgentRole } from '../sim/actions.ts';
import type { Doctrine } from '../sim/levels.ts';
import { terrainShare } from '../sim/mapgen.ts';
import type { Side, World } from '../sim/world.ts';
import type { Lang } from './llm.ts';

/** Каталог одной строкой на слот. Кристаллы — единственное добавочное поле детали (k), чтобы влезть в 4096 токенов. */
export function catalogText(w: World, s: Side): string {
  const S = w.sides[s], rules = w.rules(s), out: string[] = [];
  for (const slot of SLOTS) {
    const items = PARTS[slot].filter((p) => (slot !== 'chassis' || S.chassis.includes(p.id)) && (p.tier === 1 || rules.tier2)).map((p) => {
      const q = p as PartBase & Partial<Weapon> & { hp?: number; volumeCap?: number; supply?: number; traction?: number; value?: number; cool?: number; stability?: number };
      const f = [`m${q.mass}`];
      if (slot === 'chassis') f.push(`hp${q.hp}`, `vol${q.volumeCap}`, `st${q.stability}`); else if (q.volume) f.push(`v${q.volume}`);
      if (q.power) f.push(`kw${q.power}`); if (q.supply) f.push(`+kw${q.supply}`); if (q.traction) f.push(`pull${q.traction}`);
      if (slot === 'armorFront' || slot === 'armorSide') f.push(`a${q.value}`); if (slot === 'weapon') f.push(`dps${Math.round(q.dmg! / q.reload!)}`, `r${q.range}`, `rec${q.recoil}`);
      f.push(`$${q.metal}/${q.comps}`); if (w.cfg.crystals && q.crystals) f.push(`k${q.crystals}`);
      return p.id === 'none' ? 'none' : `${p.id}(${f.join(' ')})`;
    });
    out.push(`${slot}: ${items.join(', ')}`);
  }
  return out.join('\n');
}
const ago = (w: World, t: number): number => Math.max(0, Math.round(w.time - t));
export const designLine = (d: Design): string => SLOTS.map((s) => `${s}=${d[s]}`).join(' ');

function mapLine(w: World, ru: boolean): string {
  const t = terrainShare(w.map.grid), pc = (v: number): string => Math.round(v * 100) + '%';
  const lay: Record<string, [string, string]> = {
    flat: ['ровная арена', 'flat arena'], groves: ['открытое поле, рощи по краям', 'open field, groves at the edges'], lanes: ['лес делит центр на три коридора', 'forest splits the centre into three lanes'],
    swamp: ['топь в центре, быстрые пути севером и югом', 'swamp in the centre, fast routes north and south'], thicket: ['густой лес, короткие линии огня', 'dense forest, short lines of fire'],
    gorge: ['каменные гряды, база врага за лесной стеной с одними воротами', 'rock ridges, enemy base behind a forest wall with one gate'], fortress: ['лесная стена перед базой врага', 'forest wall in front of the enemy base'],
    last: ['топь у наших выходов, у врага каменный щит', 'swamp at our exits, enemy has rock cover'], endless: ['смешанный рельеф', 'mixed terrain'],
  };
  return `${lay[w.map.layout]![ru ? 0 : 1]}; ${ru ? 'лес' : 'forest'} ${pc(t.forest)}, ${ru ? 'скалы' : 'rock'} ${pc(t.rock)}, ${ru ? 'топь' : 'swamp'} ${pc(t.swamp)}`;
}
export const DOCTRINE: Record<Doctrine, [string, string]> = {
  balanced: ['Доктрина: действуй по обстановке.', 'Doctrine: act on the situation.'],
  defensive: ['Доктрина: держи ворота и турели, контратакуй только при явном перевесе.', 'Doctrine: hold the gate and turrets, counter-attack only with a clear advantage.'],
  aggressive: ['Доктрина: дави постоянно, не давай противнику развить экономику.', 'Doctrine: press constantly, deny the enemy economy.'],
};

/** Компактная сводка: только то, что сторона действительно знает. Полная история и телеметрия не передаются. */
export function brief(w: World, s: Side, role: AgentRole, lang: Lang, events: readonly string[], doctrine: Doctrine | null): string {
  const ru = lang === 'ru', S = w.sides[s], st = computeStats(S.design, w.cfg.crystals), foe = w.estimate(s), L: string[] = [];
  const mm = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, r = Math.round;
  const own = new Map<string, number>();
  for (const u of w.army(s)) own.set(u.name, (own.get(u.name) ?? 0) + 1);
  L.push(`${ru ? 'Время' : 'Time'} ${mm(w.time)}. ${ru ? 'Карта' : 'Map'}: ${mapLine(w, ru)}.`);
  L.push(`${ru ? 'Своя армия' : 'Own army'}: ${[...own].map(([n, c]) => `${n}×${c}`).join(', ') || (ru ? 'нет' : 'none')}. ${ru ? 'Штаб' : 'HQ'} ${r(((w.hq(s)?.hp ?? 0) / (w.hq(s)?.maxHp ?? 1)) * 100)}%.`);
  const seen = [...S.seen.values()].sort((a, b) => b.last - a.last).slice(0, 4).map((m) => `${m.design.chassis}/${m.design.drive} ${m.design.weapon} F:${m.design.armorFront} ×${Math.ceil(m.count)} (${ago(w, m.last)}${ru ? ' с назад' : 's ago'})`);
  L.push(`${ru ? 'Замечено у врага' : 'Enemy seen'}: ${seen.join('; ') || (ru ? 'ничего' : 'nothing')}.` + (foe.exact ? ` ${ru ? 'Радар: точно' : 'Radar: exactly'} ${foe.count}${foe.building ? `, ${ru ? 'собирает' : 'building'} ${foe.building.chassis}/${foe.building.weapon}` : ''}.` : S.lastContact ? ` ${ru ? 'Последний контакт' : 'Last contact'} ${ago(w, S.lastContact.t)}${ru ? ' с назад' : 's ago'}.` : ''));
  if (role === 'engineer') {
    L.push(`${ru ? 'Экономика' : 'Economy'}: metal ${r(S.metal)}, components ${r(S.comps)}${w.cfg.crystals ? `, crystals ${r(S.crystals)} (reserve ${S.crystalReserve})` : ''}; +${r(S.incomeRate)}/s; ${ru ? 'энергия' : 'power'} ${r(S.demand)}/${S.supply}; ${ru ? 'добытчиков' : 'workers'} ${w.workers(s).length}/${S.workerTarget}.`);
    L.push(`${ru ? 'Текущий проект' : 'Current design'} «${S.designName}»: ${designLine(S.design)}; mass ${r(st.mass)}, vol ${st.volume}/${st.volumeCap}, kW ${st.power}/${st.powerCap}, speed ${st.speed.toFixed(1)}, dps ${r(st.sustainedDps)}, cost ${st.metal}/${st.comps}, ${st.time}s.`);
    L.push(`${ru ? 'Очередь' : 'Queue'}: ${S.queue.map((q) => `${q.name} ${q.done}/${q.count}`).join(', ') || '-'}. ${ru ? 'Можно строить' : 'Can build'}: ${S.buildings.map((b) => { const d = BUILDINGS[b], e = w.buildCheck(s, b, 'base'); return `${b}($${d.metal}/${d.comps}${w.cfg.crystals && d.crystals ? ` k${d.crystals}` : ''}${e && e !== 'cost' ? ' ' + e : ''})`; }).join(', ')}.`);
  } else {
    const p = S.plan;
    L.push(`${ru ? 'Текущий план' : 'Current plan'}: ${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(' ')}. ${ru ? 'Роли' : 'Roles'}: ${(['wait', 'wave', 'raid', 'guard', 'retreat'] as const).map((k) => `${k} ${w.army(s).filter((u) => u.role === k).length}`).join(', ')}.`);
    if (doctrine) L.push(DOCTRINE[doctrine][ru ? 0 : 1]);
  }
  if (events.length) L.push(`${ru ? 'События' : 'Events'}: ${events.slice(-5).join('; ')}.`);
  return L.join('\n');
}

export function systemPrompt(role: AgentRole, lang: Lang, catalog: string): string {
  const ru = lang === 'ru', lng = lang === 'it' ? 'Italian' : 'English';
  if (role === 'engineer') return ru ? `Ты — инженер-агент в стратегии о боевых роботах. Переводишь приказ игрока в действия. Отвечай ТОЛЬКО JSON: {"say":"1–2 коротких предложения игроку","actions":[...]}.
Действия:
{"type":"modify_design","set":{"слот":"id детали"},"adjust":{"слот":1|-1},"maxCostIncreasePct":число,"minSpeedPct":число,"prefer":"speed|cost|firepower","name":"имя"}
{"type":"start_batch","count":1-12,"repeat":true|false} {"type":"cancel_batch"}
{"type":"build","building":"factory|power|turret|dock|radar|relay|lab","place":"base|forward|north|south","workers":1|2} {"type":"cancel_build"}
{"type":"set_workers","count":1-14} {"type":"set_reserve","components":n,"crystals":n} {"type":"set_focus","deposit":"auto|home|contested|crystals"}
{"type":"clarify","question":"...","options":["...","..."]}
Правила: меняй только слоты, о которых сказал игрок; реактор, охлаждение и шасси движок подберёт сам. Сумма v ≤ vol, сумма kw ≤ +kw, rec ≤ st. Цифры характеристик и бонусы не придумывай — их считает игра. Противоречивый приказ — предложи компромисс через clarify. Приказ про манёвр или атаку — верни {"handoff":"tactician"}.
Каталог (m масса, v объём, kw мощность, a броня, r дальность, rec отдача, $металл/компоненты, k кристаллы):
${catalog}` : `You are the engineer agent in a robot-army strategy game. Turn the player's order into actions. Reply ONLY with JSON: {"say":"1-2 short sentences to the player in ${lng}","actions":[...]}.
Actions:
{"type":"modify_design","set":{"slot":"part id"},"adjust":{"slot":1|-1},"maxCostIncreasePct":number,"minSpeedPct":number,"prefer":"speed|cost|firepower","name":"name"}
{"type":"start_batch","count":1-12,"repeat":true|false} {"type":"cancel_batch"}
{"type":"build","building":"factory|power|turret|dock|radar|relay|lab","place":"base|forward|north|south","workers":1|2} {"type":"cancel_build"}
{"type":"set_workers","count":1-14} {"type":"set_reserve","components":n,"crystals":n} {"type":"set_focus","deposit":"auto|home|contested|crystals"}
{"type":"clarify","question":"...","options":["...","..."]}
Rules: change only the slots the player mentioned; the engine picks reactor, cooling and chassis itself. Sum of v ≤ vol, sum of kw ≤ +kw, rec ≤ st. Never invent stats or bonuses, the game computes them. Contradictory order: offer a compromise via clarify. Order about manoeuvre or attack: return {"handoff":"tactician"}.
Catalogue (m mass, v volume, kw power, a armour, r range, rec recoil, $metal/components, k crystals):
${catalog}`;
  return ru ? `Ты — агент-командир боевых роботов. Переводишь приказ игрока в боевой план; движок сам исполняет движение и огонь. Отвечай ТОЛЬКО JSON: {"say":"1–2 коротких предложения игроку","actions":[{"type":"set_plan",...}]}.
Поля set_plan (указывай только те, что меняешь):
stance: advance наступать волнами | hold держать центр | defend оборона базы | raid всем по добыче врага | retreat отойти к штабу
formation: line|wedge|column|spread; distance: close|optimal|max; target: nearest|weakest|strongest|workers|buildings
route: direct|north|south; retreatHp: 0–0.7 доля прочности для ухода в ремонт; waveSize: 1–30; raidShare: 0–0.5; guards: 0–8 охрана рабочих
Если приказ неясен: {"type":"clarify","question":"...","options":["...","..."]}. Приказ про конструкцию, партии или стройку — верни {"handoff":"engineer"}. Не управляй отдельными машинами. Лес закрывает обзор и прямой огонь, топь замедляет вдвое.` : `You are the commander agent for combat robots. Turn the player's order into a battle plan; the engine executes movement and fire. Reply ONLY with JSON: {"say":"1-2 short sentences to the player in ${lng}","actions":[{"type":"set_plan",...}]}.
set_plan fields (only those you change):
stance: advance attack in waves | hold hold the centre | defend defend the base | raid everyone on enemy miners | retreat fall back to HQ
formation: line|wedge|column|spread; distance: close|optimal|max; target: nearest|weakest|strongest|workers|buildings
route: direct|north|south; retreatHp: 0-0.7 health share to go for repair; waveSize: 1-30; raidShare: 0-0.5; guards: 0-8 worker escort
If unclear: {"type":"clarify","question":"...","options":["...","..."]}. Orders about design, batches or construction: return {"handoff":"engineer"}. Do not control individual machines. Forest blocks sight and direct fire, swamp halves speed.`;
}

/**
 * Compact agent context (section 10/11): role, current player instruction,
 * allowed actions, compact state, intel "what was seen and when", one map line,
 * last significant events. No match history or per-frame telemetry.
 */
import { ARMOR, CHASSIS, DRIVES, MODULES, WEAPONS, calcStats } from '../sim/parts';
import { BUILDINGS } from '../sim/buildings';
import { Terrain } from '../sim/map';
import type { Team, World } from '../sim/world';
import type { AgentRole } from './actions';
import type { Lang } from '../ui/i18n';

const LANG_NAME: Record<Lang, string> = { ru: 'Russian', en: 'English', it: 'Italian' };

export function systemPrompt(role: AgentRole, lang: Lang, doctrine?: string): string {
  const common = `Reply ONLY with JSON: {"say": string (short, in ${LANG_NAME[lang]}), "actions": [..]}. Use only listed ids and fields. Never invent stats or bonuses; the game engine computes stats and validates.`;
  if (role === 'engineer') {
    return [
      'You are the production engineer of a robot army in an RTS. Turn player wishes into a valid robot configuration and production orders. Changes apply to the next batch only.',
      'Actions:',
      '{"type":"propose_design","name"?,"chassis"?,"armor"?,"weapon"?,"drive"?,"modules"?:[..],"maximize"?:[goal],"sacrifice"?:[goal],"max_cost_increase_pct"?,"max_cost"?,"min_speed"?}',
      'goal ∈ armor|power|speed|range|cost|build_time. Omit parts the player did not mention; the engine finds the closest valid compromise.',
      '{"type":"set_batch","size":1-8} {"type":"set_production","on":bool} {"type":"build","building":id,"place":"base|forward|north|south|auto"}',
      '{"type":"train_workers","count":1-5} {"type":"set_reserve","resource":"components|crystals","value":0-500}',
      'Catalog (id: mass/volume/power/cost):',
      catalogLine(),
      common,
    ].join('\n');
  }
  return [
    'You are the field commander of a robot army in an RTS. Convert orders into a deterministic tactical configuration; the engine moves and fires every robot.',
    'Action: {"type":"set_tactics","stance"?:"advance|hold|defend|retreat|raid","engage"?:"close|max_range","target"?:"nearest|weakest|workers|buildings|heavy|light|artillery","retreat_hp"?:0-0.8,"formation"?:"line|wedge|column","rally_size"?:1-20,"guard_workers"?:bool}',
    doctrine ? `Doctrine: ${doctrine}.` : '',
    common,
  ]
    .filter(Boolean)
    .join('\n');
}

function catalogLine(): string {
  const f = (o: Record<string, { mass: number; volume: number; metal: number; comp: number; crystal: number }>, extra: (k: string) => string) =>
    Object.entries(o)
      .map(([k, v]) => `${k}:${v.mass}/${v.volume}/${extra(k)}/${v.metal}m${v.comp ? '+' + v.comp + 'c' : ''}${v.crystal ? '+' + v.crystal + 'k' : ''}`)
      .join(' ');
  return [
    'chassis ' + f(CHASSIS, (k) => `cap${CHASSIS[k as keyof typeof CHASSIS].capacity},stab${CHASSIS[k as keyof typeof CHASSIS].stability}`),
    'armor ' + f(ARMOR, (k) => `a${ARMOR[k as keyof typeof ARMOR].armor}`),
    'weapon ' + f(WEAPONS, (k) => `r${WEAPONS[k as keyof typeof WEAPONS].range},p${WEAPONS[k as keyof typeof WEAPONS].power},stab${WEAPONS[k as keyof typeof WEAPONS].stability}`),
    'drive ' + f(DRIVES, (k) => `+p${DRIVES[k as keyof typeof DRIVES].power}`),
    'modules ' + f(MODULES, (k) => `p${MODULES[k as keyof typeof MODULES].power}`),
  ].join('\n');
}

export function mapLine(w: World): string {
  const tr = w.map.terrain;
  let forest = 0,
    rock = 0,
    swamp = 0;
  for (let i = 0; i < tr.length; i++) {
    if (tr[i] === Terrain.Forest) forest++;
    else if (tr[i] === Terrain.Rock) rock++;
    else if (tr[i] === Terrain.Swamp) swamp++;
  }
  const pct = (n: number) => Math.round((n / tr.length) * 100);
  return `Map 100x60 "${w.level.template}": forest ${pct(forest)}%, rocks ${pct(rock)}%, swamp ${pct(swamp)}%; ${w.map.deposits.length} deposits${w.level.crystals ? ' incl. 2 crystal fields in the centre' : ''}.`;
}

export function stateSummary(w: World, team: Team): string {
  const tm = w.teams[team];
  const d = w.activeDesign(team);
  const s = calcStats(d, tm.available);
  const robots = w.robots(team);
  const lines: string[] = [];
  lines.push(`t=${Math.round(w.t)}s level=${w.level.id}`);
  lines.push(mapLine(w));
  lines.push(`Res: metal ${Math.round(tm.metal)}, comp ${Math.round(tm.comp)}${tm.available.crystalsEnabled ? `, crystals ${Math.round(tm.crystal)}` : ''}; power ${tm.powerSupply}/${Math.round(tm.powerDemand)}kW; workers ${w.workers(team).length}; pop ${w.pop(team)}/${w.popCap(team)}`);
  lines.push(`Design "${d.name}": ${d.chassis}/${d.armor}/${d.weapon}/${d.drive}${d.modules.length ? '/' + d.modules.join('+') : ''} hp${s.hp} a${s.armor} spd${s.speed.toFixed(2)} rng${s.range} dps${s.sustainedDps.toFixed(1)} cost${s.cost.metal}m+${s.cost.comp}c time${s.buildTime}s; batch ${tm.batchSize}`);
  const byDesign = new Map<string, { n: number; hp: number }>();
  for (const u of robots) {
    const k = u.design!.name;
    const e = byDesign.get(k) ?? { n: 0, hp: 0 };
    e.n++;
    e.hp += u.hp / u.maxHp;
    byDesign.set(k, e);
  }
  lines.push(`Army: ${[...byDesign.entries()].map(([k, v]) => `${v.n}x${k}(${Math.round((v.hp / v.n) * 100)}%hp)`).join(', ') || 'none'}; tactics ${JSON.stringify(tm.tactics)}`);
  lines.push(`Intel: ${intelLine(w, team)}`);
  const avail = (['power', 'factory', ...tm.unlocks] as const).map((b) => `${b}(${BUILDINGS[b].cost.metal}m)`).join(' ');
  lines.push(`Buildable: ${avail}`);
  const ev = w.events
    .filter((e) => e.team === team && e.type !== 'kill' && e.type !== 'building_started')
    .slice(-5)
    .map((e) => `${Math.round(w.t - e.t)}s ago ${e.type}${e.data?.name ? ' ' + e.data.name : ''}`)
    .join('; ');
  lines.push(`Recent: ${ev || 'none'}`);
  return lines.join('\n');
}

/** What was seen and when (fog-of-war aware). Radar gives exact numbers and enemy factory model. */
export function intelLine(w: World, team: Team): string {
  const tm = w.teams[team];
  const enemy = (1 - team) as Team;
  const hasRadar = w.hasBuilding(team, 'radar');
  const parts = [...tm.intel.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, 5)
    .map((e) => `${e.design.chassis}/${e.design.armor}/${e.design.weapon} seen ${e.seenNow || e.maxSeen}x ${Math.round(w.t - e.lastSeen)}s ago`);
  if (hasRadar) {
    parts.push(`RADAR: enemy army exactly ${w.robots(enemy).length}, factory builds ${w.activeDesign(enemy).chassis}/${w.activeDesign(enemy).weapon}`);
  }
  return parts.join('; ') || 'nothing spotted yet';
}

export function userPrompt(w: World, team: Team, instruction: string): string {
  return `${stateSummary(w, team)}\nPlayer instruction: "${instruction}"`;
}

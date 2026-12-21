// Campaign levels: map layout, enemy modifiers, player unlocks, doctrine.
import { PLAYER_UNLOCK_LEVEL } from './catalog.js';

const n = (ru, en, it) => ({ ru, en, it });

export const LEVELS = [
  { index: 0, id: 'stand', name: n('Испытательный стенд', 'Test stand', 'Banco di prova'), terrain: 'flat', mirror: true, crystals: false, forwardSites: 2,
    enemyIncome: 1, enemyChassis: ['light', 'medium', 'heavy'], garrison: 0, hqHpMult: 1, doctrine: 'balanced', playerUnlocks: ['turret', 'dock', 'radar', 'outpost', 'lab', 'artillery', 'factory', 'powerplant'], resourcesMult: 3,
    brief: n('Ровная арена для проверки конструкций. Ресурсы ×3.', 'Flat arena for testing designs. Resources ×3.', 'Arena piatta per provare i progetti. Risorse ×3.') },
  { index: 1, id: 'polygone', name: n('Учебный полигон', 'Training ground', 'Poligono di addestramento'), terrain: 'polygone', mirror: true, crystals: false, forwardSites: 2,
    enemyIncome: 0.7, enemyChassis: ['light'], garrison: 0, hqHpMult: 1, doctrine: 'balanced', playerUnlocks: ['factory', 'powerplant'],
    brief: n('Пара рощ по краям карты. Противник строит только лёгких роботов, его доход ×0,7.', 'A couple of groves at the map edges. The enemy builds light robots only, income ×0.7.', 'Un paio di boschetti ai bordi. Il nemico costruisce solo robot leggeri, reddito ×0,7.') },
  { index: 2, id: 'woodland', name: n('Перелесок', 'Woodland', 'Bosco rado'), terrain: 'woodland', mirror: true, crystals: false, forwardSites: 2,
    enemyIncome: 0.85, enemyChassis: ['light', 'medium'], garrison: 0, hqHpMult: 1, doctrine: 'balanced', playerUnlocks: ['factory', 'powerplant', 'turret'],
    brief: n('Лес делит центр на три коридора. Противнику доступно среднее шасси, доход ×0,85. Вам открыта турель.', 'Forest splits the centre into three corridors. Enemy gets medium chassis, income ×0.85. You unlock the turret.', 'La foresta divide il centro in tre corridoi. Il nemico ha il telaio medio, reddito ×0,85. Sbloccate la torretta.') },
  { index: 3, id: 'swamps', name: n('Топи', 'Swamps', 'Paludi'), terrain: 'swamps', mirror: true, crystals: false, forwardSites: 2,
    enemyIncome: 0.95, enemyChassis: ['light', 'medium'], garrison: 0, hqHpMult: 1, doctrine: 'balanced', playerUnlocks: ['factory', 'powerplant', 'turret', 'dock'],
    brief: n('Топь в центре и лес. Доход противника ×0,95. Вам открыт ремонтный док.', 'Swamp in the centre and forest. Enemy income ×0.95. You unlock the repair dock.', 'Palude al centro e foresta. Reddito nemico ×0,95. Sbloccate il dock di riparazione.') },
  { index: 4, id: 'thicket', name: n('Чаща', 'Thicket', 'Bosco fitto'), terrain: 'thicket', mirror: true, crystals: true, forwardSites: 2,
    enemyIncome: 1.0, enemyChassis: ['light', 'medium', 'heavy'], garrison: 0, hqHpMult: 1, doctrine: 'balanced', playerUnlocks: ['factory', 'powerplant', 'turret', 'dock', 'radar'],
    brief: n('Густой лес, кристаллы в центре карты. Противнику доступны все шасси, доход ×1,0. Вам открыты радар и кристаллы.', 'Dense forest, crystals in the centre. Enemy gets all chassis, income ×1.0. You unlock radar and crystals.', 'Forest fitta, cristalli al centro. Il nemico ha tutti i telai, reddito ×1,0. Sbloccate radar e cristalli.') },
  { index: 5, id: 'canyon', name: n('Ущелье', 'Canyon', 'Canyon'), terrain: 'canyon', mirror: true, crystals: true, forwardSites: 3,
    enemyIncome: 1.1, enemyChassis: ['light', 'medium', 'heavy'], garrison: 2, hqHpMult: 1, doctrine: 'defensive', playerUnlocks: ['factory', 'powerplant', 'turret', 'dock', 'radar', 'outpost'],
    brief: n('Каменные гряды, базы за лесной стеной с одними воротами. Доход ×1,1, гарнизон из двух машин, оборонительная доктрина. Вам открыт передовой пункт приёма.', 'Rock ridges, bases behind a forest wall with a single gate. Income ×1.1, garrison of two, defensive doctrine. You unlock the forward outpost.', 'Creste rocciose, basi dietro una parete boschiva con un solo varco. Reddito ×1,1, guarnigione di due, dottrina difensiva. Sbloccate l’avamposto.') },
  { index: 6, id: 'fortress', name: n('Крепость', 'Fortress', 'Fortezza'), terrain: 'fortress', mirror: true, crystals: true, forwardSites: 3,
    enemyIncome: 1.05, enemyChassis: ['light', 'medium', 'heavy'], garrison: 2, hqHpMult: 1.25, doctrine: 'defensive', enemyArtillery: true, playerUnlocks: ['factory', 'powerplant', 'turret', 'dock', 'radar', 'outpost', 'lab', 'artillery'], tier2NeedsLab: true,
    brief: n('Лесная стена перед базой противника; доход ×1,05, артиллерийская турель у штаба, штаб прочнее в 1,25 раза; детали второго уровня требуют лабораторию. Вам открыта лаборатория.', 'Forest wall before the enemy base; income ×1.05, artillery turret at HQ, HQ ×1.25 durability; tier-2 parts need the laboratory. You unlock the laboratory.', 'Mura boschive davanti alla base nemica; reddito ×1,05, torretta d’artiglieria al QG, QG ×1,25; i componenti di livello 2 richiedono il laboratorio. Sbloccate il laboratorio.') },
  { index: 7, id: 'laststand', name: n('Последний рубеж', 'Last stand', 'Ultima linea'), terrain: 'laststand', mirror: false, crystals: true, forwardSites: 3,
    enemyIncome: 1.15, enemyChassis: ['light', 'medium', 'heavy'], garrison: 3, hqHpMult: 1.25, doctrine: 'aggressive', playerUnlocks: ['factory', 'powerplant', 'turret', 'dock', 'radar', 'outpost', 'lab', 'artillery'], tier2NeedsLab: true,
    brief: n('Асимметричная карта, неудобная для вас: доход ×1,15, гарнизон из трёх машин, штаб прочнее в 1,25 раза, агрессивная доктрина.', 'Asymmetric map that favours the enemy: income ×1.15, garrison of three, HQ ×1.25, aggressive doctrine.', 'Mappa asimmetrica favorevole al nemico: reddito ×1,15, guarnigione di tre, QG ×1,25, dottrina aggressiva.') },
];

export function endlessLevel(k) {
  // k >= 8: new map each level, income +5% per level, garrison grows, second factory from endless level 4.
  const e = k - 7;
  const names = ['wild'];
  const terrain = names[(k * 7) % names.length];
  const ru = `Бесконечный режим · уровень ${k}`, en = `Endless mode · level ${k}`, it = `Modalità infinita · livello ${k}`;
  return {
    index: k, id: 'endless' + k, name: n(ru, en, it), terrain, mirror: true, crystals: true, forwardSites: 2 + (k % 3),
    enemyIncome: 1.1 + 0.05 * e, enemyChassis: ['light', 'medium', 'heavy'], garrison: Math.min(6, 1 + e), hqHpMult: 1.25,
    doctrine: ['aggressive', 'defensive', 'balanced'][k % 3], enemyArtillery: true, enemySecondFactory: e >= 4,
    playerUnlocks: ['factory', 'powerplant', 'turret', 'dock', 'radar', 'outpost', 'lab', 'artillery'], tier2NeedsLab: true,
    brief: n(`Новая карта, доход противника ×${(1.1 + 0.05 * e).toFixed(2)}, гарнизон ${Math.min(6, 1 + e)}.`, `New map, enemy income ×${(1.1 + 0.05 * e).toFixed(2)}, garrison ${Math.min(6, 1 + e)}.`, `Nuova mappa, reddito nemico ×${(1.1 + 0.05 * e).toFixed(2)}, guarnigione ${Math.min(6, 1 + e)}.`),
  };
}

export function getLevel(index) {
  if (index < LEVELS.length) return LEVELS[index];
  return endlessLevel(index);
}

export const PROGRESS_KEY = 'steel-minds-progress-v1';

export function loadProgress(storage) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return { unlocked: 1, wins: {} };
    const raw = store.getItem(PROGRESS_KEY);
    if (!raw) return { unlocked: 1, wins: {} };
    const p = JSON.parse(raw);
    return { unlocked: Math.max(1, p.unlocked | 0), wins: p.wins || {} };
  } catch {
    return { unlocked: 1, wins: {} };
  }
}

export function saveProgress(progress, storage) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (store) store.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch { /* ignore */ }
}

export function unlocksFor(level) {
  return new Set(level.playerUnlocks || ['factory', 'powerplant']);
}

export function playerUnlockLevel(type) {
  return PLAYER_UNLOCK_LEVEL[type] ?? 99;
}

export const DOCTRINES = {
  balanced: n('держит оборону, пока не соберёт отряд, затем наступает', 'holds until a squad gathers, then attacks', 'difende finché non raccoglie una squadra, poi attacca'),
  defensive: n('обороняется, атакует только крупными силами', 'defends, attacks only with large forces', 'si difende, attacca solo con forze numerose'),
  aggressive: n('атакует рано и постоянно', 'attacks early and constantly', 'attacca presto e di continuo'),
};

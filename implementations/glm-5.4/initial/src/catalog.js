// Part and building catalogs. All balance numbers live here.
// Names are given per language: [ru, en, it].

const n = (ru, en, it) => ({ ru, en, it });

export const CHASSIS = {
  light: {
    id: 'light', name: n('Лёгкое', 'Light', 'Leggero'), tier: 1,
    mass: 40, hp: 80, speed: 7.0, vol: 6, sight: 24, clearance: 1, stability: 0,
    massLimit: 70, cooling: 3, cost: { metal: 20, components: 0, crystals: 0 },
    desc: n('Быстрое, видит далеко, пролезает в узкие проходы', 'Fast, long sight, fits narrow gaps', 'Veloce, vista lunga, passa nei passaggi stretti'),
  },
  medium: {
    id: 'medium', name: n('Среднее', 'Medium', 'Medio'), tier: 1,
    mass: 80, hp: 160, speed: 5.5, vol: 10, sight: 20, clearance: 2, stability: 1,
    massLimit: 140, cooling: 3, cost: { metal: 45, components: 10, crystals: 0 },
    desc: n('Баланс массы, объёма и скорости', 'Balance of mass, volume and speed', 'Equilibrio tra massa, volume e velocità'),
  },
  heavy: {
    id: 'heavy', name: n('Тяжёлое', 'Heavy', 'Pesante'), tier: 1,
    mass: 150, hp: 320, speed: 4.0, vol: 16, sight: 18, clearance: 3, stability: 2,
    massLimit: 260, cooling: 3, cost: { metal: 90, components: 25, crystals: 20 },
    desc: n('Прочное, выдерживает тяжёлое оружие, но медленное и широкое', 'Tough, mounts heavy weapons, but slow and wide', 'Robusto, regge armi pesanti, ma lento e ingombrante'),
  },
};

export const DRIVES = {
  wheels: {
    id: 'wheels', name: n('Колёса', 'Wheels', 'Ruote'), tier: 1,
    mass: 10, vol: 1, power: 0, speedMult: 1.0, stability: 0, carryMult: 1.0,
    cost: { metal: 5, components: 8, crystals: 0 },
    desc: n('Быстро и дёшево, но тяжёлое оружие не удержать', 'Fast and cheap, cannot steady heavy weapons', 'Veloce ed economico, ma non stabilizza le armi pesanti'),
  },
  tracks: {
    id: 'tracks', name: n('Гусеницы', 'Tracks', 'Cingoli'), tier: 1,
    mass: 30, vol: 3, power: 8, speedMult: 0.9, stability: 1, carryMult: 1.3,
    cost: { metal: 12, components: 15, crystals: 0 },
    desc: n('Стабильная платформа для пушек, везёт больше груза', 'Stable gun platform, carries more load', 'Piattaforma stabile per i cannoni, trasporta più carico'),
  },
};

export const ARMORS = {
  light: {
    id: 'light', name: n('Лёгкая', 'Light', 'Leggera'), tier: 1, hpMult: 1.0, mass: 0, reduction: 0,
    cost: { metal: 0, components: 0, crystals: 0 }, desc: n('Без защиты', 'No protection', 'Nessuna protezione'),
  },
  standard: {
    id: 'standard', name: n('Стандартная', 'Standard', 'Standard'), tier: 1, hpMult: 1.4, mass: 15, reduction: 0,
    cost: { metal: 5, components: 10, crystals: 0 }, desc: n('+40% прочности', '+40% durability', '+40% resistenza'),
  },
  heavy: {
    id: 'heavy', name: n('Тяжёлая', 'Heavy', 'Pesante'), tier: 1, hpMult: 2.0, mass: 40, reduction: 0,
    cost: { metal: 10, components: 25, crystals: 0 }, desc: n('+100% прочности, заметно тяжелее', '+100% durability, much heavier', '+100% resistenza, molto più pesante'),
  },
  reactive: {
    id: 'reactive', name: n('Реактивная', 'Reactive', 'Reattiva'), tier: 2, hpMult: 2.3, mass: 55, reduction: 0.2,
    cost: { metal: 12, components: 30, crystals: 15 }, desc: n('+130% прочности, −20% урона', '+130% durability, −20% damage', '+130% resistenza, −20% danni'),
  },
};

// stabilityReq: minimum (chassis.stability + drive.stability) needed to mount the weapon.
export const WEAPONS = {
  blade: {
    id: 'blade', name: n('Клинок', 'Blade', 'Lama'), tier: 1,
    range: 2.2, dps: 38, heat: 0, power: 0, mass: 6, vol: 1, interval: 0.5, stabilityReq: 0, arc: false,
    cost: { metal: 5, components: 5, crystals: 0 },
    desc: n('Ближний бой, не тратит энергию и не греется', 'Melee, no power, no heat', 'Corpo a corpo, senza energia né calore'),
  },
  mg: {
    id: 'mg', name: n('Пулемёт', 'Machine gun', 'Mitragliatrice'), tier: 1,
    range: 7.5, dps: 24, heat: 6, power: 4, mass: 10, vol: 2, interval: 0.25, stabilityReq: 0, arc: false,
    cost: { metal: 8, components: 12, crystals: 0 },
    desc: n('Средняя дистанция, быстрый огонь', 'Mid range, rapid fire', 'Gittata media, fuoco rapido'),
  },
  cannon: {
    id: 'cannon', name: n('Пушка', 'Cannon', 'Cannone'), tier: 1,
    range: 12, dps: 34, heat: 22, power: 6, mass: 30, vol: 3, interval: 1.5, stabilityReq: 1, arc: false,
    cost: { metal: 15, components: 25, crystals: 0 },
    desc: n('Дальнобойная, нужна стабильная платформа', 'Long range, needs a stable platform', 'Gittata lunga, richiede una piattaforma stabile'),
  },
  mortar: {
    id: 'mortar', name: n('Мортира', 'Mortar', 'Mortaio'), tier: 1,
    range: 16, minRange: 4, dps: 22, heat: 30, power: 8, mass: 35, vol: 4, interval: 2.5, stabilityReq: 2, arc: true, splash: 1.6,
    cost: { metal: 18, components: 30, crystals: 0 },
    desc: n('Навесной огонь через лес по подсвеченной цели', 'Arc fire over forest at spotted targets', 'Tiro ad arco oltre la foresta su bersagli avvistati'),
  },
  plasma: {
    id: 'plasma', name: n('Плазма', 'Plasma', 'Plasma'), tier: 2,
    range: 9, dps: 60, heat: 35, power: 16, mass: 24, vol: 3, interval: 1.0, stabilityReq: 1, arc: false,
    cost: { metal: 12, components: 35, crystals: 10 },
    desc: n('Очень высокий урон, жадная до энергии и охлаждения', 'Very high damage, hungry for power and cooling', 'Danni molto alti, esige energia e raffreddamento'),
  },
  railgun: {
    id: 'railgun', name: n('Рельсотрон', 'Railgun', 'Railgun'), tier: 2,
    range: 20, dps: 48, heat: 45, power: 22, mass: 40, vol: 4, interval: 2.0, stabilityReq: 2, arc: false,
    cost: { metal: 20, components: 45, crystals: 25 },
    desc: n('Максимальная дальность, сильный перегрев', 'Maximum range, heavy overheating', 'Gittata massima, forte surriscaldamento'),
  },
};

export const BATTERIES = {
  small: {
    id: 'small', name: n('Малая батарея', 'Small battery', 'Batteria piccola'), tier: 1, power: 20, vol: 2, mass: 5,
    cost: { metal: 4, components: 5, crystals: 0 }, desc: n('20 кВт', '20 kW', '20 kW'),
  },
  large: {
    id: 'large', name: n('Большая батарея', 'Large battery', 'Batteria grande'), tier: 1, power: 45, vol: 4, mass: 14,
    cost: { metal: 8, components: 12, crystals: 0 }, desc: n('45 кВт', '45 kW', '45 kW'),
  },
};

export const COOLINGS = {
  basic: {
    id: 'basic', name: n('Базовое охлаждение', 'Basic cooling', 'Raffreddamento base'), tier: 1, rate: 6, vol: 1, mass: 2,
    cost: { metal: 2, components: 2, crystals: 0 }, desc: n('6 тепла/с', '6 heat/s', '6 calore/s'),
  },
  advanced: {
    id: 'advanced', name: n('Усиленное охлаждение', 'Advanced cooling', 'Raffreddamento avanzato'), tier: 1, rate: 14, vol: 2, mass: 5,
    cost: { metal: 4, components: 8, crystals: 0 }, desc: n('14 тепла/с', '14 heat/s', '14 calore/s'),
  },
};

export const MODULES = {
  none: {
    id: 'none', name: n('Нет модуля', 'No module', 'Nessun modulo'), tier: 1, sightMult: 1, power: 0, vol: 0, mass: 0,
    cost: { metal: 0, components: 0, crystals: 0 }, desc: n('', '', ''),
  },
  radar: {
    id: 'radar', name: n('Радар', 'Radar', 'Radar'), tier: 1, sightMult: 1.3, power: 10, vol: 1, mass: 6,
    cost: { metal: 6, components: 20, crystals: 0 }, desc: n('Обзор ×1,3', 'Sight ×1.3', 'Vista ×1,3'),
  },
};

export const PART_GROUPS = {
  chassis: CHASSIS, drive: DRIVES, armor: ARMORS, weapon: WEAPONS,
  battery: BATTERIES, cooling: COOLINGS, module: MODULES,
};

export const DEFAULT_DESIGN = {
  chassis: 'light', drive: 'wheels', armor: 'light', weapon: 'mg',
  battery: 'small', cooling: 'basic', module: 'none',
};

export const TIER2_PARTS = new Set(['plasma', 'railgun', 'reactive']);

export function isTier2(partId) {
  return TIER2_PARTS.has(partId);
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------
export const BUILDINGS = {
  hq: {
    id: 'hq', name: n('Штаб', 'Headquarters', 'Quartier generale'), size: 4, hp: 1500, sight: 24,
    cost: null, buildTime: 0, power: 0, repair: 10, dropoff: true, buildable: false,
    desc: n('Главный командный центр. Потеряйте его — проиграете', 'Command center. Lose it and you lose', 'Centro di comando. Se lo perdi, perdi'),
  },
  factory: {
    id: 'factory', name: n('Завод', 'Factory', 'Fabbrica'), size: 3, hp: 700, sight: 18,
    cost: { metal: 150, components: 0, crystals: 0 }, buildTime: 28, power: 50, buildable: true,
    desc: n('Собирает партии роботов', 'Assembles robot batches', 'Assembla lotti di robot'),
  },
  powerplant: {
    id: 'powerplant', name: n('Электростанция', 'Power plant', 'Centrale elettrica'), size: 2, hp: 400, sight: 18,
    cost: { metal: 100, components: 0, crystals: 0 }, buildTime: 18, supply: 150, buildable: true,
    desc: n('+150 кВт мощности', '+150 kW of power', '+150 kW di potenza'),
  },
  turret: {
    id: 'turret', name: n('Турель', 'Turret', 'Torretta'), size: 1, hp: 350, sight: 16,
    cost: { metal: 120, components: 30, crystals: 0 }, buildTime: 15, power: 20, range: 15, dps: 35, buildable: true,
    desc: n('Автоматическая оборона, дальность 15', 'Automatic defense, range 15', 'Difesa automatica, gittata 15'),
  },
  dock: {
    id: 'dock', name: n('Ремонтный док', 'Repair dock', 'Dock di riparazione'), size: 2, hp: 450, sight: 18,
    cost: { metal: 140, components: 20, crystals: 0 }, buildTime: 18, power: 60, repair: 25, buildable: true,
    desc: n('Ремонт 25 прочности/с вне штаба', 'Repairs 25 hp/s outside HQ', 'Ripara 25 hp/s fuori dal QG'),
  },
  radar: {
    id: 'radar', name: n('Радарная вышка', 'Radar tower', 'Torre radar'), size: 1, hp: 250, sight: 40,
    cost: { metal: 160, components: 40, crystals: 20 }, buildTime: 18, power: 40, buildable: true,
    desc: n('Обзор 40, точная численность врага в сводке', 'Sight 40, exact enemy count in briefings', 'Vista 40, conteggio esatto del nemico nei rapporti'),
  },
  outpost: {
    id: 'outpost', name: n('Передовой пункт приёма', 'Forward outpost', 'Avamposto'), size: 2, hp: 400, sight: 18,
    cost: { metal: 180, components: 0, crystals: 0 }, buildTime: 20, power: 10, dropoff: true, buildable: true,
    desc: n('Сдача руды у дальних месторождений', 'Drop-off near distant deposits', 'Punto di consegna vicino ai giacimenti lontani'),
  },
  lab: {
    id: 'lab', name: n('Лаборатория', 'Laboratory', 'Laboratorio'), size: 2, hp: 500, sight: 18,
    cost: { metal: 250, components: 80, crystals: 40 }, buildTime: 25, power: 50, buildable: true, unlockTier2: true,
    desc: n('Открывает детали второго уровня', 'Unlocks tier-2 parts', 'Sblocca i componenti di livello 2'),
  },
  artillery: {
    id: 'artillery', name: n('Артиллерийская турель', 'Artillery turret', 'Torretta d’artiglieria'), size: 1, hp: 300, sight: 18,
    cost: { metal: 220, components: 60, crystals: 30 }, buildTime: 22, power: 40, range: 28, dps: 30, arc: true, minRange: 6, splash: 2, buildable: true,
    desc: n('Навесной огонь через лес, дальность 28', 'Arc fire over forest, range 28', 'Tiro ad arco oltre la foresta, gittata 28'),
  },
};

export const BUILD_ORDER = ['turret', 'dock', 'radar', 'outpost', 'lab', 'artillery', 'factory', 'powerplant'];

// Level at which the player may build each building (campaign unlock).
export const PLAYER_UNLOCK_LEVEL = {
  turret: 2, dock: 3, radar: 4, outpost: 5, lab: 6, artillery: 6, factory: 1, powerplant: 1,
};

export const SITE_KINDS = ['base', 'forward'];

export const RESOURCE_NAMES = {
  metal: n('Металл', 'Metal', 'Metallo'),
  components: n('Компоненты', 'Components', 'Componenti'),
  crystals: n('Кристаллы', 'Crystals', 'Cristalli'),
  power: n('Мощность', 'Power', 'Potenza'),
  pop: n('Роботы', 'Robots', 'Robot'),
};

export function partName(group, id, lang) {
  const p = PART_GROUPS[group] && PART_GROUPS[group][id];
  return p ? p.name[lang] || p.name.en : id;
}

export function buildingName(id, lang) {
  const b = BUILDINGS[id];
  return b ? b.name[lang] || b.name.en : id;
}

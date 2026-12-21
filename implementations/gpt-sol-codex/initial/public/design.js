export const PARTS = {
  chassis: {
    light: {
      name: 'Шершень',
      en: 'Hornet',
      it: 'Calabrone',
      hp: 100,
      mass: 29,
      volume: 39,
      output: 48,
      cooling: 22,
      stability: 1,
      metal: 24,
      parts: 4,
    },
    medium: {
      name: 'Бастион',
      en: 'Bastion',
      it: 'Bastione',
      hp: 139,
      mass: 40,
      volume: 49,
      output: 61,
      cooling: 29,
      stability: 2,
      metal: 32,
      parts: 6,
    },
    heavy: {
      name: 'Титан',
      en: 'Titan',
      it: 'Titano',
      hp: 187,
      mass: 57,
      volume: 63,
      output: 84,
      cooling: 38,
      stability: 3,
      metal: 48,
      parts: 10,
      crystals: 20,
    },
  },
  armor: {
    light: {
      name: 'Лёгкая',
      en: 'Light',
      it: 'Leggera',
      hp: 12,
      mass: 4,
      volume: 3,
      metal: 5,
      parts: 0,
    },
    front: {
      name: 'Лобовая',
      en: 'Frontal',
      it: 'Frontale',
      hp: 50,
      mass: 13,
      volume: 7,
      metal: 15,
      parts: 2,
    },
    plated: {
      name: 'Усиленная',
      en: 'Plated',
      it: 'Rinforzata',
      hp: 89,
      mass: 22,
      volume: 14,
      metal: 27,
      parts: 4,
    },
    reactive: {
      name: 'Реактивная',
      en: 'Reactive',
      it: 'Reattiva',
      hp: 120,
      mass: 24,
      volume: 16,
      metal: 34,
      parts: 7,
      crystals: 10,
      tier: 2,
    },
  },
  weapon: {
    pulse: {
      name: 'Импульсник',
      en: 'Pulse gun',
      it: 'Fucile a impulsi',
      damage: 17,
      cooldown: 0.72,
      range: 8,
      mass: 8,
      volume: 8,
      draw: 12,
      heat: 12,
      stability: 1,
      metal: 11,
      parts: 3,
    },
    cannon: {
      name: 'Дальняя пушка',
      en: 'Long-range cannon',
      it: 'Cannone a lungo raggio',
      damage: 45,
      cooldown: 1.65,
      range: 18,
      mass: 15,
      volume: 14,
      draw: 20,
      heat: 20,
      stability: 1,
      metal: 17,
      parts: 4,
    },
    plasma: {
      name: 'Плазма',
      en: 'Plasma',
      it: 'Plasma',
      damage: 41,
      cooldown: 0.85,
      range: 11,
      mass: 20,
      volume: 16,
      draw: 32,
      heat: 32,
      stability: 2,
      metal: 25,
      parts: 8,
      crystals: 15,
      tier: 2,
    },
    rail: {
      name: 'Рельсотрон',
      en: 'Railgun',
      it: 'Cannone a rotaia',
      damage: 87,
      cooldown: 2.5,
      range: 24,
      mass: 26,
      volume: 22,
      draw: 38,
      heat: 30,
      stability: 3,
      metal: 32,
      parts: 10,
      crystals: 25,
      tier: 2,
    },
  },
  sensor: {
    none: { name: 'Штатный', en: 'Stock', it: 'Standard' },
    radar: {
      name: 'Радар',
      en: 'Radar',
      it: 'Radar',
      mass: 3,
      volume: 5,
      draw: 6,
      heat: 2,
      metal: 12,
      parts: 5,
      min: 4,
    },
  },
  drive: {
    standard: {
      name: 'Стандарт',
      en: 'Standard',
      it: 'Standard',
      thrust: 267,
      mass: 8,
      volume: 8,
      draw: 18,
      heat: 3,
      metal: 7,
      parts: 3,
    },
    turbo: {
      name: 'Форсаж',
      en: 'Turbo',
      it: 'Turbo',
      thrust: 414,
      mass: 14,
      volume: 13,
      draw: 29,
      heat: 7,
      metal: 15,
      parts: 5,
    },
  },
};

export const INITIAL_DESIGN = Object.freeze({
  chassis: 'light',
  armor: 'light',
  weapon: 'pulse',
  drive: 'standard',
  sensor: 'none',
});
export const TACTICS = [
  'advance',
  'hold',
  'range',
  'retreat',
  'flank',
  'guard',
];

export function calculate(design, rules = { level: 0, lab: false }) {
  const selected = {};
  for (const [category, options] of Object.entries(PARTS)) {
    const value = design[category] ?? (category === 'sensor' ? 'none' : '');
    if (!Object.hasOwn(options, value)) return { issues: ['unknownPart'] };
    selected[category] = options[value];
  }
  const { chassis, armor, weapon, sensor, drive } = selected;
  const values = Object.values(selected);
  const sum = (key) =>
    values.reduce((total, part) => total + (part[key] || 0), 0);
  const mass = sum('mass');
  const volume =
    armor.volume + weapon.volume + drive.volume + (sensor.volume || 0);
  const draw = sum('draw');
  const heat = sum('heat');
  const issues = [];
  if (volume > chassis.volume) issues.push('volume');
  if (draw > chassis.output) issues.push('power');
  if (weapon.stability > chassis.stability) issues.push('stability');
  if (rules.level && values.some((part) => part.min > rules.level))
    issues.push('technology');
  if (
    values.some((part) => part.tier === 2) &&
    rules.level > 0 &&
    (rules.level < 4 || (rules.level >= 6 && !rules.lab))
  )
    issues.push('technology');
  return {
    issues,
    hp: chassis.hp + armor.hp,
    damage: weapon.damage,
    cooldown: weapon.cooldown,
    range: weapon.range,
    speed: +(drive.thrust / mass).toFixed(2),
    mass,
    volume,
    capacity: chassis.volume,
    draw,
    output: chassis.output,
    heat,
    cooling: chassis.cooling,
    stability: weapon.stability,
    metal: sum('metal'),
    parts: sum('parts'),
    crystals: rules.level >= 4 ? sum('crystals') : 0,
    seconds: +(3.8 + (mass - 49) * 0.065 + (weapon.tier ? 1 : 0)).toFixed(1),
    visionFactor: sensor.min ? 1.3 : 1,
    dps: +(
      weapon.damage / Math.max(weapon.cooldown, heat / chassis.cooling)
    ).toFixed(1),
  };
}

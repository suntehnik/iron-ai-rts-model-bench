// Indexed component catalogue. Derived values are never taken from agent output.
export const parts = {
  chassis: ['Колёса', 'Гусеницы', 'Тяжёлое'],
  armor: ['Лёгкая', 'Лобовая', 'Усиленная', 'Реактивная'],
  gun: ['Автомат', 'Дальняя пушка', 'Плазма', 'Рельсотрон', 'Гаубица'],
  drive: ['Стандарт', 'Турбо'],
  sensor: ['Оптика', 'Радар'],
};
export const initial = { chassis: 1, armor: 0, gun: 0, drive: 0, sensor: 0 };
export const plans = ['Наступление', 'Дальний бой', 'Оборона', 'Отступление', 'Обход', 'Охрана рабочих'];
export const targets = ['Ближайшие', 'Добытчики', 'Штаб', 'Слабые'];
export const shapes = ['Линия', 'Клин', 'Колонна'];
export const buildings = [
  'Завод',
  'Генератор',
  'Турель',
  'Ремонтный док',
  'Радар',
  'Пункт приёма',
  'Лаборатория',
  'Арт. турель',
];
export const zones = ['База', 'Передовая', 'Север', 'Юг'];
export const costs = [
  [260, 50, 0, 24, 80],
  [130, 20, 0, 14, -120],
  [120, 30, 0, 14, 20],
  [140, 20, 0, 16, 60],
  [160, 40, 20, 18, 40],
  [180, 0, 0, 16, 10],
  [250, 80, 40, 22, 50],
  [220, 60, 30, 22, 40],
];
export const unlock = [0, 0, 2, 3, 4, 5, 6, 6];
export function stats(d, l = 0) {
  const { chassis: c, armor: a, gun: g, drive: v, sensor: s } = d;
  const advanced = g === 2 || g === 3 || a === 3;
  const mass = 6 + c * 4 + [0, 3, 7, 5][a] + [1, 5, 4, 7, 6][g] + v * 2 + s;
  const power = 3 + v * 5 + [2, 4, 7, 8, 5][g] + s * 2 + (a === 3 ? 2 : 0),
    maxPower = 10 + c * 4;
  const volume = 3 + v * 2 + [0, 1, 3, 2][a] + [1, 3, 3, 5, 4][g] + s,
    maxVolume = 8 + c * 3;
  const metal = 44 + c * 19 + [0, 8, 21, 28][a] + [0, 14, 16, 28, 21][g] + 12 * v + 6 * s;
  const comp = 9 + c * 3 + v * 7 + [0, 4, 10, 14, 6][g] + s * 6 + (a === 3 ? 5 : 0);
  const gems = l >= 4 ? 20 * (c === 2) + 10 * (a === 3) + [0, 0, 10, 15, 0][g] : 0;
  const time = +(metal * 0.044 + comp * 0.044 + 1).toFixed(1);
  const cd = [0.64, 1.56, 0.86, 2.1, 2.3][g];
  const heat = [10, 18, 26, 38, 28][g];
  const damage = [12, 32, 28, 64, 42][g];
  const speed = +((21 + 5 * c + v * 15) / (mass * 0.59 + 4)).toFixed(1);
  return {
    mass,
    power,
    maxPower,
    volume,
    maxVolume,
    metal,
    comp,
    gems,
    time,
    cd,
    heat,
    damage,
    speed,
    hp: 80 + 46 * c + [0, 46, 99, 130][a],
    range: [10, 19, 12, 22, 25][g],
    sight: [24, 20, 18][c] * (s ? 1.3 : 1),
    advanced,
    error:
      g >= 3 && c === 0
        ? 'Недостаточная устойчивость'
        : power > maxPower
          ? 'Не хватает мощности'
          : volume > maxVolume
            ? 'Мало места в корпусе'
            : '',
  };
}
const allowed = {
  design: {
    ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length - 1])),
    count: 12,
    cap: 200,
    repeat: 1,
  },
  tactic: { plan: plans.length - 1, target: 3, shape: 2, retreat: 90 },
  worker: {},
  build: { building: 7, zone: 3, crew: 2 },
  reserve: { amount: 500 },
  stop: {},
};
export function validate(a) {
  if (
    !a ||
    typeof a !== 'object' ||
    Array.isArray(a) ||
    typeof a.type !== 'string' ||
    !Object.hasOwn(allowed, a.type)
  )
    throw Error('Недопустимое действие');
  const schema = allowed[a.type];
  for (const [k, v] of Object.entries(a)) {
    if (k === 'type') continue;
    if (!Object.hasOwn(schema, k) || !Number.isInteger(v) || v < 0 || v > schema[k])
      throw Error('Недопустимый параметр');
  }
  if (
    (a.type === 'build' && (a.building == null || a.zone == null || a.crew === 0)) ||
    (a.type === 'reserve' && a.amount == null) ||
    a.count === 0 ||
    (a.type === 'tactic' && Object.keys(a).length === 1)
  )
    throw Error('Неполная команда');
  return a;
}
export function project(side, action, level, base = side.design) {
  validate(action);
  let d = { ...base };
  for (const k in parts) if (action[k] != null) d[k] = action[k];
  const old = stats(side.design, level);
  const cap = action.cap == null ? Infinity : (old.metal + old.comp) * (1 + action.cap / 100);
  function issue(b) {
    const s = stats(b, level);
    return (
      s.error ||
      (s.advanced && level >= 6 && !side.lab
        ? 'Нужна лаборатория'
        : s.metal + s.comp > cap + 1e-6
          ? 'Лимит стоимости'
          : '')
    );
  }
  const reason = issue(d);
  if (!reason) return { d, s: stats(d, level), reason };
  let best,
    score = Infinity;
  for (let chassis = 0; chassis < 3; chassis++)
    for (let armor = 0; armor <= d.armor; armor++)
      for (let gun of new Set([d.gun, 1, 0]))
        for (let drive = 0; drive <= d.drive; drive++)
          for (let sensor = 0; sensor <= d.sensor; sensor++) {
            const b = { chassis, armor, gun, drive, sensor };
            if (issue(b)) continue;
            let loss = 0;
            for (let k in parts)
              if (b[k] !== d[k]) loss += (action[k] != null ? 8 : 1) + Math.abs(b[k] - d[k]);
            if (loss < score) {
              score = loss;
              best = b;
            }
          }
  if (!best) throw Error(reason);
  return { d: best, s: stats(best, level), reason };
}
export const kinds = ['factory', 'power', 'turret', 'dock', 'radar', 'depot', 'lab', 'artillery'];

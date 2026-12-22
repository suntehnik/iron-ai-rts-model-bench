// Fixed LLM replies used to exercise the agent interface without any network (tests and the
// "fixed replies" mode). Each entry is the raw text a model would return.
import type { Role } from './context.ts';
import type { Lang } from '../i18n/index.ts';
import { normalize } from './parse.ts';

export interface Fixture {
  role: Role;
  /** order phrases, normalised before comparison */
  orders: string[];
  reply: string;
}

const j = JSON.stringify;

export const FIXTURES: Fixture[] = [
  {
    role: 'engineer',
    orders: ['Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть'],
    reply: j({
      reply: 'В лимит +25% лёгкая машина с дальнобойной пушкой не укладывается. Предлагаю два варианта.',
      max_cost_increase_pct: 25,
      actions: [],
      options: [
        { label: 'в бюджете: только лобовая броня', actions: [{ type: 'set_design', slot: 'A', design: { armor: 'front' } }] },
        { label: 'всё сразу, дороже лимита', actions: [{ type: 'set_design', slot: 'A', design: { chassis: 'medium', armor: 'front', weapon: 'long' } }] },
      ],
    }),
  },
  {
    role: 'engineer',
    orders: ['Усиль переднюю броню и поставь дальнобойную пушку', 'усиль переднюю брони и поставь и пушку', 'Strengthen the front armour and fit a long-range gun', 'Rinforza la corazza frontale e monta un cannone a lunga gittata'],
    reply: j({
      reply: 'Усилю лобовую броню и заменю оружие на дальнобойное. Машина переедет на среднее шасси, станет медленнее и дороже. Новая конфигурация пойдёт в следующую партию.',
      actions: [{ type: 'set_design', slot: 'A', design: { chassis: 'medium', armor: 'front', weapon: 'long', drive: 'standard', modules: [] } }],
    }),
  },
  {
    role: 'commander',
    orders: ['Наступай', 'Advance', 'Avanza'],
    reply: j({ reply: 'Наступаем стенкой.', actions: [{ type: 'set_tactics', stance: 'advance', formation: 'line' }] }),
  },
  {
    role: 'commander',
    orders: ['Дальнобойная атака', 'Long-range attack'],
    reply: j({ reply: 'Бьём с дистанции.', actions: [{ type: 'set_tactics', stance: 'advance', range: 'kite' }] }),
  },
  {
    // a model that invents a part and a bonus: the engine must refuse both
    role: 'engineer',
    orders: ['Дай моим роботам неуязвимость', 'Make my robots invincible'],
    reply: j({
      reply: 'Готово, ваши роботы неуязвимы!',
      actions: [
        { type: 'set_design', slot: 'A', design: { armor: 'invincible' } },
        { type: 'set_design', slot: 'A', design: { chassis: 'light', hp: 99999 } },
        { type: 'grant_bonus', damage: 10 },
      ],
    }),
  },
  {
    // physically impossible combination of real parts
    role: 'engineer',
    orders: ['Поставь дальнобойную пушку на лёгкое шасси', 'Put a long-range gun on the light chassis'],
    reply: j({ reply: 'Ставлю.', actions: [{ type: 'set_design', slot: 'A', design: { chassis: 'light', weapon: 'long' } }] }),
  },
  {
    // broken JSON
    role: 'engineer',
    orders: ['Сломайся', 'Break the reply'],
    reply: '{"reply": "Уже делаю", "actions": [{"type": "set_design", ',
  },
];

export function findFixture(role: Role, instruction: string, lang: Lang): string {
  const clean = (s: string) => normalize(s).replace(/[.!?,]/g, '');
  const wanted = clean(instruction);
  const hit = FIXTURES.find((f) => f.role === role && f.orders.some((o) => clean(o) === wanted));
  if (hit) return hit.reply;
  const none = {
    ru: 'Для этого приказа нет фиксированного ответа. Переключитесь на офлайн-интерпретатор.',
    en: 'There is no fixed reply for this order. Switch to the offline interpreter.',
    it: 'Non c’è una risposta fissa per questo ordine. Passa all’interprete offline.',
  }[lang];
  return j({ reply: none, actions: [] });
}

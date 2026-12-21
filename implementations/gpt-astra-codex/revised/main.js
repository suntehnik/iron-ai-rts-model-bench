import { Effects } from './effects.js';
const effects = new Effects();
import { tr, translateUI } from './i18n.js';
import { names } from './terrain.js';
import { prepare, drawBot, sprite } from './art.js';
import { Match, dt, clamp } from './engine.js';
import { View, point } from './view.js';
import { stats, parts, plans, targets, shapes, buildings, zones, unlock, costs, kinds } from './design.js';
import { Meter, order, speak, Recorder } from './services.js';
const $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)];
const icons = {
  mic: 'M8 5a4 4 0 0 1 8 0v7a4 4 0 0 1-8 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v4M8 23h8',
  send: 'M2 3l20 9-20 9 4-9Z M6 12h16',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8L6 20Z',
  menu: 'M3 5h18M3 12h18M3 19h18',
  flag: 'M5 22V3q4-3 8 0t8 0v11q-4 3-8 0t-8 0',
  close: 'M5 5l14 14M5 19L19 5',
  cross: 'M2 12h5m10 0h5M12 2v5m0 10v5M4 12a8 8 0 1 1 16 0 8 8 0 0 1-16 0',
  right: 'M9 5l7 7-7 7',
  factory: 'M3 20V4h4v8l7-5v5l7-5v13ZM8 16h1m5 0h1',
};
const icon = (k) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
  (k === 'pause' ? 4 : 2) +
  '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  icons[k] +
  '"/></svg>';
for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
const esc = (t) =>
  String(t)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (id, label, cls = '') =>
  '<button data-act="' + id + '" class="' + cls + '">' + label + '</button>';
const close = btn('close', icon('close'), 'close');
const fmt = (t) => [Math.floor(t / 60), Math.floor(t % 60)].map((n) => String(n).padStart(2, '0')).join(':');
const ico = (j) =>
  j === 4
    ? '<b class="coin">C</b>'
    : j === 5
      ? '<i>◆</i>'
      : '<b class="ico" style="--p:-' + [20, 134, 247, 360][j] + 'px"></b>';
const price = (a) =>
  a
    .map((v, j) =>
      v ? '<span class="row" style="margin:0;gap:4px">' + ico(j === 2 ? 5 : j) + v + '</span>' : '',
    )
    .join('');
const panel = $('#panel'),
  modal = $('#modal'),
  shade = $('#shade'),
  input = $('#text'),
  tip = $('#tip'),
  canvas = $('#world');
let m,
  b,
  view,
  paused = false,
  rate = 1,
  scale,
  hover,
  draft,
  mode = '',
  msg = '',
  meter,
  lang = 'ru',
  sound = false,
  record = null,
  busy = false,
  lastReply = '',
  lastDesign = '';
let unlocked = 1;
try {
  lang = localStorage.getItem('front.lang') || 'ru';
  unlocked = Number(localStorage.getItem('front.level')) || 1;
} catch {}
let previewSignature = '',
  toastTimer,
  emptyNotified = false,
  lastEconomy = '';
function toast(text, ms = 3300) {
  const el = $('#toast');
  el.textContent = text;
  el.style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.opacity = 0), ms);
}
function resize() {
  scale = Math.min(innerWidth / 1260, innerHeight / 765, Math.max(innerWidth / 1672, innerHeight / 941));
  Object.assign($('#hud').style, {
    width: innerWidth / scale + 'px',
    height: innerHeight / scale + 'px',
    transform: 'scale(' + scale + ')',
  });
  canvas.width = Math.max(1300, Math.min(2500, Math.round(innerWidth * devicePixelRatio)));
  canvas.height = Math.round((canvas.width * 941) / 1672);
}
resize();
window.addEventListener('resize', resize);
function start(level = 0, spectate = false) {
  if (record) {
    record.close();
    record = null;
    $('#mic').classList.remove('listening');
  }
  emptyNotified = false;
  lastEconomy = '';
  clearTimeout(toastTimer);
  $('#toast').style.opacity = 0;
  m = new Match(level, spectate);
  b = m.sides[0];
  meter = new Meter(meter?.balance, meter?.limit);
  rate = 1;
  paused = false;
  hover = null;
  view.focus(836, 470, 1);
  view.marks.width = 1672;
  input.value = '';
  lastDesign = '';
  lastReply = '';
  closeAll();
  $('#resources').innerHTML = [0, 1, 2, 3, ...(level >= 4 ? [5] : []), 4]
    .map(
      (j) =>
        '<button data-act="' +
        (j === 4 ? 'wallet' : 'economy') +
        '" id="res' +
        j +
        '">' +
        ico(j) +
        '<span></span></button>',
    )
    .join('');
  $('#slots').innerHTML =
    ['Броня', 'Орудие', 'Шасси', 'Привод']
      .map(
        (name, j) =>
          '<button data-act="parts' +
          j +
          '" title="' +
          name +
          '"><b class="part" style="--p:-' +
          [1333, 1414, 1497, 1580][j] +
          'px"></b></button>',
      )
      .join('') + btn('design', 'Собрать', 'primary');
  $('#level span').textContent =
    (spectate ? 'ИИ × ИИ · ' : '') + (level ? level + ' · ' + names[Math.min(8, level)] : 'Кампания');
  $('#deck').hidden = spectate;
  hud();
}
function closeAll() {
  panel.hidden = true;
  shade.hidden = true;
  mode = '';
  draft = null;
  msg = '';
  lastDesign = '';
  tip.hidden = true;
}
function show(modeName, body, overlay = false) {
  if (modeName !== 'preview') {
    draft = null;
    msg = '';
  }
  mode = modeName;
  const root = overlay ? modal : panel;
  shade.hidden = !overlay;
  panel.hidden = overlay;
  tip.hidden = true;
  root.innerHTML = close + body;
  root.scrollTop = 0;
}
function levels(watch = false) {
  const buttons = names.map(
    (n, j) =>
      '<button data-act="' +
      (watch ? 'watch' : 'level') +
      j +
      '" ' +
      (watch || j <= unlocked ? '' : 'disabled') +
      ' class="' +
      (j === m.level ? 'active' : '') +
      '">' +
      (j ? j + ' · ' : '') +
      n +
      '</button>',
  );
  show(
    'levels',
    '<h2>Кампания</h2><p>Победа открывает следующую карту. Прогресс хранится на этом устройстве.</p><div class="row">' +
      btn('campaign', 'Игрок против ИИ', !watch ? 'active' : '') +
      btn('spectator', 'ИИ против ИИ', watch ? 'active' : '') +
      '</div><div class="grid">' +
      buttons.join('') +
      '</div>' +
      (watch || unlocked > 8
        ? '<div class="row">Уровень <input id="endless" type="number" min="8" value="' +
          Math.max(unlocked, 8) +
          '">' +
          btn(watch ? 'watchMax' : 'levelMax', 'Начать') +
          '</div>'
        : '') +
      '<p class="muted">Арена — ровное поле без тумана войны. На картах кампании тёмные участки скрывают вражеские машины.</p>',
    true,
  );
}
function menu() {
  draft = null;
  msg = '';

  show(
    'menu',
    '<h2>РОБОФРОНТ</h2><p>Уничтожьте оранжевый штаб. Добытчики привозят металл, завод собирает партию. Заказывайте подкрепления до того, как иссякнет очередь.</p><div class="grid">' +
      btn('resume', 'Продолжить', 'primary') +
      btn('restart', 'Новый бой') +
      btn('campaign', 'Кампания') +
      btn('help', 'Как играть') +
      btn('wallet', 'Услуги ИИ') +
      btn('effects', 'Звук · ' + (effects.enabled ? 'вкл' : 'выкл')) +
      btn('voice', 'Озвучка · ' + (sound ? 'вкл' : 'выкл')) +
      '</div><div class="row">' +
      ['ru', 'en', 'it']
        .map((l, i) => btn('lang' + l, ['Русский', 'English', 'Italiano'][i], l === lang ? 'active' : ''))
        .join('') +
      '</div>',
    true,
  );
}
function wallet() {
  let rows = meter.rows
    .map(
      (v, i) =>
        '<tr><td>' +
        ['Инженер', 'Тактик', 'Речь → текст', 'Озвучка'][i] +
        '</td><td>' +
        v.calls +
        '</td><td>' +
        (i < 2 ? v.input + ' / ' + v.output : v.seconds.toFixed(1) + ' с') +
        '</td><td>' +
        Math.round(v.delay / (v.calls || 1)) +
        '</td><td>' +
        v.paid +
        '</td></tr>',
    )
    .join('');
  show(
    'wallet',
    '<h2>Тестовые монеты</h2><p>Баланс ' +
      meter.balance +
      ' C · Израсходовано за бой ' +
      meter.spent +
      ' C</p><table><tr><th>Сервис</th><th>Вызовы</th><th>Вход / выход</th><th>мс</th><th>C</th></tr>' +
      rows +
      '</table><p>1 C за 1000 токенов или 5 секунд аудио с округлением вверх. Токены оценены по длине текста. Ответы ИИ локальные, по шаблонам.</p><div class="row">Лимит на бой <input type="number" min="0" max="9999" id="limit" value="' +
      meter.limit +
      '">' +
      btn('save', 'Сохранить', 'primary') +
      btn('credit', '+ 100 C') +
      '</div><p class="warn">' +
      (meter.left < 2 ? 'Мало монет. Без новых запросов действует последний план.' : '') +
      '</p>',
    true,
  );
}
function help() {
  show(
    'help',
    '<h2>Команды агенту</h2><p>Нажмите микрофон, говорите и нажмите ещё раз или дождитесь тишины. Текст отправляйте клавишей Enter. Выберите пример для предпросмотра.</p><div class="grid">' +
      [
        'Усиль переднюю броню и поставь дальнюю пушку',
        'Собери 3 быстрых лёгких робота',
        'Наступай клином',
        'Отступай при 30%',
        'Дальнобойная атака',
        'Атакуй добытчиков',
        'Охраняй рабочих',
        'Выпусти добытчика',
      ]
        .map((t, j) => btn('example', t))
        .join('') +
      '</div><p>Приказы вступают в силу после подтверждения. Новая модель попадёт в конец очереди. Отступившие машины восстанавливаются у штаба.</p><small>Пробел — пауза · Esc — отмена · Колесо и мини-карта — масштаб · Перетаскивание — обзор</small>',
    true,
  );
}
function economy() {
  show(
    'economy',
    '<h2>Производство</h2><p>Добытчики ' +
      b.workers.length +
      ' / 10 · ' +
      (b.workerTime ? 'Новый через ' + Math.ceil(b.workerTime) + ' с' : '34 металла за рейс') +
      '</p><p>Переработка 4 металла → 5 компонентов/с до запаса 220</p><p>Мощность ' +
      b.used +
      ' / ' +
      b.capacity +
      ' кВт · Работа ' +
      Math.round(b.factor * 100) +
      '%</p><div class="row">' +
      btn('worker', '+ Добытчик') +
      btn('design', 'Партия', 'primary') +
      (b.repeat ? btn('stop', 'Стоп повтор') : '') +
      '</div><p>Очередь · ' +
      b.queue.length +
      ' / 24</p><small>' +
      b.queue.map((it) => 'M' + it.version).join(' → ') +
      '</small><div class="row">' +
      btn('build', 'Строительство') +
      (m.level >= 4 ? btn('reserve', 'Резерв ◆ ' + b.reserve) : '') +
      '</div><div id="construction"></div>',
  );
  updateBuilds();
}
function updateBuilds() {
  const box = $('#construction');
  if (!box) return;
  const content = b.builds
    .filter((u) => u.build)
    .map(
      (u) =>
        '<div class="row">' +
        buildings[kinds.indexOf(u.kind)] +
        ' ' +
        Math.floor((100 * u.build.work) / u.build.duration) +
        '% · ' +
        b.workers.filter((w) => w.job === u).length +
        ' / ' +
        u.build.crew +
        btn('cancel' + u.id, 'Отмена 75%') +
        '</div>',
    )
    .join('');
  if (content !== box.dataset.last) {
    box.innerHTML = content;
    box.dataset.last = content;
  }
}
function hud() {
  if (mode === 'economy') {
    const sig = [
      b.workers.length,
      Math.ceil(b.workerTime || 0),
      b.used,
      b.capacity,
      b.queue.length,
      b.builds.length,
      b.repeat,
    ].join();
    if (sig !== lastEconomy) {
      lastEconomy = sig;
      economy();
    } else updateBuilds();
  }
  if (
    !b.queue.length &&
    !emptyNotified &&
    m.winner === null &&
    shade.hidden &&
    !m.spectate &&
    !record &&
    !b.repeat
  ) {
    emptyNotified = true;
    if (panel.hidden) toast('Завод свободен. Закажите партию через микрофон или текст', 4400);
  }
  if (b.queue.length) emptyNotified = false;
  const now = fmt(m.time);
  $('#clock').textContent = now;
  $('#speed').textContent = '×' + rate;
  const p = $('#pause');
  if (p.dataset.icon !== (paused ? 'play' : 'pause'))
    p.innerHTML = icon((p.dataset.icon = paused ? 'play' : 'pause'));
  const values = [b.metal, b.comp, b.capacity - b.used, b.army.length + '/48', meter.balance, b.gems];
  const titles = [
    'Металл',
    'Компоненты',
    'Свободная мощность, кВт',
    'Армия',
    'Монеты · расход ' + meter.spent + ' / ' + meter.limit,
    'Кристаллы',
  ];
  values.forEach((n, j) => {
    let r = $('#res' + j);
    if (r) {
      r.title = titles[j];
      r.querySelector('span').textContent = n;
      r.classList.toggle('warn', (j === 2 && n < 0) || (j === 4 && meter.left < 2));
    }
  });
  $('#orders span').textContent = plans[b.plan];
  $('#factory').classList.toggle('warn', !b.queue.length);
  $('#factory span').textContent = b.queue.length
    ? 'Завод  ·  ' +
      b.queue.length +
      '  /  ' +
      Math.ceil(b.queue[0].left / b.factor) +
      ' с' +
      (b.repeat ? '   ∞' : '')
    : b.repeat
      ? 'Ожидаю ресурсы'
      : 'Заказать партию';
  $('#progress').style.width = (b.queue.length ? 100 * (1 - b.queue[0].left / b.queue[0].time) : 0) + '%';
  let d = b.design;
  if (draft) {
    let q = m.quote(0, draft);
    if (q.model) {
      d = q.model.d;
      if (JSON.stringify(d) !== previewSignature) {
        preview(draft);
        return;
      }
    }
    const button = $('[data-act=confirm]');
    if (button) {
      button.disabled = !!q.error;
      $('#warning').textContent = q.error;
    }
  }
  const key = JSON.stringify(d) + (b.version || 1);
  if (lastDesign !== key) {
    lastDesign = key;
    const st = stats(d, m.level),
      old = stats(b.design, m.level);
    const tank = $('#tank'),
      c = tank.getContext('2d');
    c.clearRect(0, 0, 260, 132);
    if (d.chassis === 1 && d.gun === 0 && d.armor === 0 && !d.drive && !d.sensor)
      sprite(c, 'hero', 130, 131, 230);
    else
      drawBot(
        c,
        { d, side: 0, face: 1, id: 1 },
        130,
        128,
        d.chassis === 2 ? 211 : d.chassis === 1 ? (d.gun ? 186 : 112) : d.gun ? 151 : 123,
      );
    $('#modelName').textContent =
      ['Скаут', 'Бастион', 'Титан'][d.chassis] +
      '  М-' +
      ((b.version || 1) + (JSON.stringify(d) !== JSON.stringify(b.design) ? 1 : 0));
    $('#stats').innerHTML = [
      ['Прочность', 'hp', 300],
      ['Огонь', 'damage', 64],
      ['Скорость', 'speed', 6],
    ]
      .map(
        ([label, k, max]) =>
          '<div class="stat"><label>' +
          label +
          '<span>' +
          (old[k] !== st[k] ? old[k] + ' → ' : '') +
          st[k] +
          '</span></label><div class="bar"><div style="width:' +
          Math.min((st[k] / max) * 100, 100) +
          '%"></div></div></div>',
      )
      .join('');
  }
}
const select = (key, values, v, label) =>
  '<label><small>' +
  label +
  '</small><select data-key="' +
  key +
  '">' +
  values
    .map((name, i) => '<option value="' + i + '" ' + (i === v ? 'selected' : '') + '>' + name + '</option>')
    .join('') +
  '</select></label>';
const componentNames = ['Шасси', 'Броня', 'Орудие', 'Привод', 'Обзор'];
function preview(a, text = msg) {
  const q = m.quote(0, a);
  draft = a;
  msg = text;
  previewSignature = JSON.stringify(q.model?.d);
  let title = '',
    body = '',
    apply = 'Подтвердить';
  if (a.type === 'design') {
    let { d, s, reason } = q.model,
      old = stats(b.design, m.level);
    title = 'Конструктор';
    apply = 'Выпустить ×' + q.count;
    body =
      (reason ? '<p class="warn">' + reason + ' · Предлагаю вариант</p>' : '') +
      '<div class="grid">' +
      Object.keys(parts)
        .map((k, j) => select(k, parts[k], d[k], componentNames[j]))
        .join('') +
      select(
        'count',
        Array.from({ length: 12 }, (_, i) => '× ' + (i + 1)),
        q.count - 1,
        'Партия',
      ) +
      '</div>';
    const change = [
      s.hp !== old.hp ? (s.hp > old.hp ? 'Прочнее' : 'Легче') : null,
      s.range !== old.range ? (s.range > old.range ? 'дальше стреляет' : 'ближний бой') : null,
      s.speed !== old.speed ? (s.speed > old.speed ? 'быстрее' : 'медленнее') : null,
    ]
      .filter(Boolean)
      .join(' · ');
    if (change) body += '<p class="good">' + change + '</p>';
    body +=
      '<p>Дальность ' +
      old.range +
      ' → ' +
      s.range +
      ' · Масса ' +
      old.mass +
      ' → ' +
      s.mass +
      ' · Нагрев +' +
      s.heat +
      '</p><small>Питание ' +
      s.power +
      '/' +
      s.maxPower +
      ' · Объём ' +
      s.volume +
      '/' +
      s.maxVolume +
      ' · ' +
      old.time +
      ' → ' +
      s.time +
      ' с/шт.</small><div class="row spread"><label><input id="repeat" type="checkbox" ' +
      (a.repeat ? 'checked' : '') +
      '> Повтор выпуска</label><small>За шт. ' +
      old.metal +
      ' → ' +
      s.metal +
      ' металла</small></div>' +
      (a.cap !== undefined
        ? '<small>Лимит стоимости +' +
          a.cap +
          '% · ' +
          (old.metal + old.comp) +
          ' → ' +
          (s.metal + s.comp) +
          '</small>'
        : '');
  } else if (a.type === 'tactic') {
    title = 'Тактический приказ';
    body =
      '<div class="grid">' +
      select('plan', plans, a.plan ?? b.plan, 'Манёвр') +
      select('target', targets, a.target ?? b.target, 'Цель') +
      select('shape', shapes, a.shape ?? b.shape, 'Строй') +
      '<label><small>Отход при прочности</small><div class="row"><input type="number" id="retreat" min="0" max="90" value="' +
      (a.retreat ?? b.retreat) +
      '"> %</div></label></div><p>Приказ получат все машины, включая подкрепления.</p>';
    if (m.level) {
      const intel = b.intel;
      body +=
        '<p class="good">Разведка · Видно ' +
        intel.seen +
        ' · Контакт ' +
        (intel.contact != null ? fmt(intel.contact) : '—') +
        '</p>';
      if (intel.lastModel)
        body +=
          '<small>' +
          parts.chassis[intel.lastModel.chassis] +
          ' · ' +
          parts.gun[intel.lastModel.gun] +
          '</small>';
      if (intel.army != null)
        body +=
          '<p>Радар · Армия ' +
          intel.army +
          ' · Завод ' +
          (intel.production ? parts.gun[intel.production.gun] : '—') +
          '</p>';
    }
  } else if (a.type === 'build') {
    title = 'Строительство';
    apply = 'Построить';
    const k = a.building;
    body =
      '<div class="grid">' +
      select(
        'building',
        buildings.filter((_, j) => unlock[j] <= m.level),
        k,
        'Здание',
      ) +
      select('zone', zones, a.zone, 'Сектор') +
      select('crew', ['Один', 'Двое ×1,6'], (a.crew || 1) - 1, 'Добытчики') +
      '</div><p>' +
      [
        'Собирает ещё одну машину параллельно',
        'Добавляет 120 кВт',
        'Защита в радиусе 15',
        'Ремонт 25 ед/с',
        'Обзор 40 и сводка об армии',
        'Приём руды у передовой',
        'Открывает детали второго уровня',
        'Навесной огонь на 28',
      ][k] +
      '</p><small>' +
      -costs[k][4] +
      ' кВт · Во время стройки рабочие не добывают</small>';
  } else if (a.type === 'worker') {
    title = 'Новый добытчик';
    body = '<p>Штаб отправит рабочего к ближайшим залежам.</p>';
  } else if (a.type === 'stop') title = 'Остановить повтор';
  else if (a.type === 'reserve') {
    title = 'Резерв ◆';
    body =
      '<p>При нехватке кристаллов один рабочий отправится в центр. Цель запаса <input type=number id=amount min=0 max=500 value=' +
      a.amount +
      '></p>';
  } else throw Error('Строительство пока недоступно');
  show(
    'preview',
    '<h2>' +
      title +
      '</h2>' +
      (text ? '<blockquote>' + esc(text) + '</blockquote>' : '') +
      body +
      (q.time
        ? '<div class="row">' +
          price(q.cost) +
          ' · ' +
          Number((q.time / (a.crew === 2 ? 1.6 : 1)).toFixed(1)) +
          ' с</div>'
        : '') +
      '<p class="warn" id="warning"></p><div class="row">' +
      btn('confirm', apply, 'primary') +
      btn('refine', 'Уточнить') +
      btn('close', 'Отмена') +
      '</div>',
  );
  lastReply =
    title +
    '. ' +
    (q.model
      ? Object.keys(parts)
          .map((k) => parts[k][q.model.d[k]])
          .join(', ') +
        '. ' +
        q.cost[0] +
        ' металла.'
      : a.type === 'tactic'
        ? plans[a.plan ?? b.plan]
        : '');
  hud();
}
panel.onchange = (e) => {
  if (!draft) return;
  let k = e.target.dataset.key,
    v = Number(e.target.value);
  let a = { ...draft };
  if (k) {
    if (a.type === 'design' && k !== 'count') Object.assign(a, m.quote(0, a).model.d);
    a[k] = k === 'count' || k === 'crew' ? v + 1 : v;
  }
  if (e.target.id === 'amount') a.amount = clamp(Math.round(v), 0, 500);
  if (e.target.id === 'repeat') a.repeat = +e.target.checked;
  if (e.target.id === 'retreat') a.retreat = clamp(Math.round(v), 0, 90);
  preview(a);
};
async function send(text) {
  if (!text.trim()) return help();
  if (/^(отмена|отмени|cancel|annulla)$/i.test(text.trim())) {
    closeAll();
    input.value = '';
    return;
  }
  if (m.spectate || busy || m.winner !== null) return;
  busy = true;
  try {
    const active = m;
    const a = await order(m, meter, text, draft, lang);
    if (m !== active) return;
    preview(a, text);
    input.value = '';
    input.blur();
    if (sound) speak(meter, tr(lastReply, lang), lang).catch((e) => toast(e.message));
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
  }
}
$('#command').onsubmit = (e) => {
  e.preventDefault();
  send(input.value);
};
const mic = $('#mic');
async function stopAudio() {
  if (!record) return;
  const active = m,
    r = record;
  record = null;
  mic.classList.remove('listening');
  toast('Распознаю…');
  mic.disabled = true;
  try {
    const text = await r.stop(meter, lang);
    if (m !== active || m.winner !== null) return;
    input.value = text;
    toast('«' + text + '»');
    await send(text);
  } catch (e) {
    toast(e.message);
  } finally {
    mic.disabled = false;
  }
}
mic.onclick = async () => {
  if (location.protocol === 'file:') return toast('Для голоса запустите npm start и откройте localhost');
  if (record) return stopAudio();
  mic.disabled = true;
  try {
    meter.check(1);
    const r = new Recorder();
    await r.start(stopAudio);
    record = r;
    mic.classList.add('listening');
    toast('Слушаю… Нажмите ещё раз для отправки', 12000);
  } catch (e) {
    toast('Микрофон · ' + e.message);
  } finally {
    mic.disabled = false;
  }
};
function action(id, el) {
  if (id === 'close' || id === 'resume') {
    if (m.winner !== null) return levels();
    closeAll();
    if (id === 'resume') paused = false;
    return;
  }
  if (id === 'campaign' || id === 'spectator') return levels(id === 'spectator');
  if (id.startsWith('level') || id.startsWith('watch')) {
    const watch = id.startsWith('watch');
    const level = id.endsWith('Max')
      ? clamp(Math.trunc(+$('#endless').value), 8, watch ? 999 : unlocked)
      : Number(id.slice(5));
    return start(level, watch);
  }
  if (id === 'restart') return start(m.level, m.spectate);
  if (id === 'wallet') return wallet();
  if (id === 'credit') {
    meter.balance += 100;
    return wallet();
  }
  if (id === 'save') {
    meter.limit = clamp(Math.round(+$('#limit').value), 0, 9999);
    return wallet();
  }
  if (id.startsWith('lang')) {
    lang = id.slice(4);
    try {
      localStorage.setItem('front.lang', lang);
    } catch {}
    menu();
    translateUI(lang);
    return;
  }
  if (id === 'effects') {
    effects.enabled = !effects.enabled;
    effects.start();
    return menu();
  }
  if (id === 'voice') {
    if (location.protocol === 'file:') {
      closeAll();
      return toast('Для голоса запустите npm start и откройте localhost');
    }
    sound = !sound;
    return menu();
  }
  if (id === 'help') return help();
  if (id === 'example') {
    shade.hidden = true;
    return send(el.textContent);
  }
  if (id === 'economy') return economy();
  if (m.spectate || m.winner !== null) return;
  if (id === 'reserve') return preview({ type: 'reserve', amount: b.reserve }, '');
  if (id === 'build') return preview({ type: 'build', building: 0, zone: 0, crew: 1 }, '');
  if (id.startsWith('cancel')) {
    m.cancel(
      b,
      b.builds.find((u) => u.id === +id.slice(6)),
    );
    return economy();
  }
  if (id === 'refine') {
    input.focus();
    return;
  }
  if (id === 'confirm' && draft) {
    const type = draft.type;
    if (type === 'design' && JSON.stringify(m.quote(0, draft).model.d) !== previewSignature)
      return preview(draft);
    if (m.execute(0, draft)) {
      effects.confirm();
      closeAll();
      toast(
        type === 'design'
          ? 'Партия в очереди · М-' + (b.version || 1)
          : type === 'tactic'
            ? 'Выполняю · ' + plans[b.plan]
            : 'Приказ принят',
      );
    } else toast(m.quote(0, draft).error);
    return;
  }
  if (id.startsWith('parts') || id === 'design') {
    preview({ type: 'design', count: 3, repeat: +b.repeat }, '');
    if (id !== 'design') $('[data-key=' + ['armor', 'gun', 'chassis', 'drive'][+id.at(-1)] + ']').focus();
  } else if (id === 'worker' || id === 'stop') preview({ type: id }, '');
}
document.addEventListener('pointerdown', () => effects.start(), { once: true });
document.addEventListener('click', (e) => {
  let el = e.target.closest('[data-act]');
  if (el) action(el.dataset.act, el);
});
$('#level').onclick = () => levels(m.spectate);
$('#menu').onclick = menu;
$('#orders').onclick = () => !m.spectate && preview({ type: 'tactic', plan: b.plan }, '');
$('#factory').onclick = economy;
$('#inspect').onclick = () => action('design');
$('#pause').onclick = () => {
  paused = !paused;
  hud();
};
$('#speed').onclick = () => {
  rate = rate === 1 ? 2 : rate === 2 ? 4 : 1;
  hud();
};
document.onkeydown = (e) => {
  if (e.key === 'Escape') {
    if (record) {
      record.close();
      record = null;
      mic.classList.remove('listening');
      return toast('Отмена');
    }
    if (m.winner !== null) return finish();
    if (shade.hidden && panel.hidden) menu();
    else closeAll();
    input.blur();
  }
  if (e.target.closest('input,select')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    $('#pause').click();
  }
  if (e.key === 'Enter' && !e.target.closest('button') && shade.hidden) {
    e.preventDefault();
    input.focus();
  }
};
let drag;
canvas.onwheel = (e) => {
  e.preventDefault();
  let [x, y] = view.coords(e);
  view.focus(x, y, view.zoom - Math.sign(e.deltaY) * 0.25);
};
canvas.onpointerdown = (e) => {
  drag = [e.clientX, e.clientY, view.x, view.y];
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointerup = (e) => {
  if (drag && Math.abs(e.clientX - drag[0]) < 4 && hover?.kind === 'factory' && !hover.side) economy();
  drag = null;
};
canvas.onpointermove = (e) => {
  if (drag)
    view.focus(
      drag[2] + ((drag[0] - e.clientX) * 1672) / innerWidth / view.zoom,
      drag[3] + ((drag[1] - e.clientY) * 941) / innerHeight / view.zoom,
      view.zoom,
    );
  hover = view.hit(...view.coords(e));
  tip.hidden = !hover || !!drag;
  if (!tip.hidden) {
    tip.style.left = clamp(e.clientX / scale + 18, 5, innerWidth / scale - 368) + 'px';
    tip.style.top = Math.min(e.clientY / scale + 20, innerHeight / scale - 112) + 'px';
    tip.innerHTML = hover.kind
      ? (hover.s
          ? parts.chassis[hover.d.chassis] +
            ' · ' +
            parts.gun[hover.d.gun] +
            ' · ' +
            parts.armor[hover.d.armor]
          : { hq: 'Штаб', worker: 'Добытчик', factory: 'Завод', power: 'Генератор' }[hover.kind] ||
            buildings[kinds.indexOf(hover.kind)]) +
        '<br><small>' +
        Math.ceil(hover.hp) +
        ' / ' +
        hover.max +
        '</small>'
      : hover.gem
        ? 'Кристаллы'
        : 'Залежи металла';
  }
};
canvas.onpointerleave = () => {
  tip.hidden = true;
  hover = null;
};
$('#mini').onclick = (e) => {
  let r = e.target.getBoundingClientRect();
  view.focus(
    ...point({ x: (100 * (e.clientX - r.left)) / r.width, y: (60 * (e.clientY - r.top)) / r.height }),
    view.zoom === 1 ? 1.7 : view.zoom,
  );
};
$('#mini').ondblclick = () => view.focus(836, 470, 1);
function finish() {
  if (!m.spectate && !m.winner && m.level) {
    unlocked = Math.max(unlocked, m.level + 1);
    try {
      localStorage.setItem('front.level', String(unlocked));
    } catch {}
  }
  closeAll();
  show(
    'end',
    '<h2>' +
      (m.spectate
        ? m.winner
          ? 'Оранжевые победили'
          : 'Бирюзовые победили'
        : m.winner
          ? 'Поражение'
          : 'Победа') +
      '</h2><p>' +
      (m.spectate
        ? ''
        : m.winner
          ? 'Ваш штаб уничтожен. Попробуйте непрерывный выпуск и дальний бой.'
          : 'Штаб противника уничтожен!') +
      '</p><p>' +
      fmt(m.time) +
      ' · Уничтожено ' +
      b.kills +
      ' · Потери ' +
      m.sides[1].kills +
      '</p><div class="row">' +
      (!m.spectate && !m.winner ? btn('level' + (m.level + 1), 'Следующий уровень', 'primary') : '') +
      btn('restart', 'Сыграть снова') +
      btn('campaign', 'Кампания') +
      '</div>',
    true,
  );
}
let last = 0,
  debt = 0,
  uiTime = 0;
function frame(t) {
  if (!paused && shade.hidden && m.winner === null) {
    debt += Math.min(0.2, (t - last) / 1000) * rate;
    while (debt >= dt) {
      m.step();
      debt -= dt;
    }
    if (m.winner !== null) finish();
  }
  last = t;
  if (t - uiTime > 120) {
    hud();
    if (lang !== 'ru') translateUI(lang);
    uiTime = t;
  }
  view.pad = draft?.type === 'build' ? m.quote(0, draft).pad : null;
  effects.play(m, !!record || paused || !shade.hidden);
  view.draw(m, hover);
  requestAnimationFrame(frame);
}
await prepare();
sprite($('#portrait').getContext('2d'), 'portrait', 78, 143, 156);
view = new View(canvas, $('#mini'));
start();
requestAnimationFrame(frame);

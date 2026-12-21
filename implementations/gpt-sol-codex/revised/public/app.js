import {
  Game,
  BUILDINGS,
  STEP,
  BATCH_SIZE,
  UNIT_CAP,
  MAX_QUEUE,
} from './engine.js';
import { PARTS, calculate } from './design.js';
import { interpret } from './agent.js';
import { paintPreview, paintPortrait } from './art.js';
import { Renderer } from './render.js';
import { icon, paintIcons } from './icons.js';
import { LANGS, translator } from './i18n.js';

const $ = (id) => document.getElementById(id);
const input = $('instruction');
const modal = $('modal');
const renderer = new Renderer($('battlefield'), $('minimap'));
const number = (value, digits = 0) =>
  new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(
    value,
  );
const pad = (number) => String(number).padStart(2, '0');
const time = (seconds) =>
  `${pad(Math.floor(seconds / 60))}:${pad(Math.floor(seconds % 60))}`;
const text = (id, value) => {
  if ($(id).textContent !== String(value)) $(id).textContent = value;
};
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );
const local = (key, fallback) => {
  try {
    return localStorage.getItem('mechfront.' + key) ?? fallback;
  } catch {
    return fallback;
  }
};
const save = (key, value) => {
  try {
    localStorage.setItem('mechfront.' + key, value);
  } catch {
    /* Continue the match when storage is disabled. */
  }
};
let language = local('language', 'ru');
if (!LANGS.includes(language)) language = 'ru';
let t = translator(language);
let game = new Game();
let tab = 'design';
let paused = false;
let speed = 1;
let proposal = null;
let commandVersion = 0;
let message = { key: 'greeting', args: [] };
let recorder;
let micPending = false;
let announceTimer;
let lastEvent;
let productionSignature = '';
let buildZone = 'base';
let voiceText = '';
let crew = 1;
let unlocked = Math.max(1, Number(local('progress', '1')) || 1);

function tell(key, ...args) {
  message = { key, args };
  text('agent-reply', t(key, ...args));
}

function announce(key, ...args) {
  text('announcer', t(key, ...args));
  $('announcer').classList.add('show');
  clearTimeout(announceTimer);
  announceTimer = setTimeout(
    () => $('announcer').classList.remove('show'),
    2200,
  );
}

function label(id, value) {
  const button = $(id);
  button.title = value;
  button.setAttribute('aria-label', value);
}

function translate() {
  document.documentElement.lang = language;
  document.title =
    language === 'ru' ? 'Мехфронт — Рубеж' : 'Mechfront — Frontier';
  for (const element of document.querySelectorAll('[data-t]'))
    element.textContent = t(element.dataset.t);
  text('brand-first', language === 'ru' ? 'МЕХ' : 'MECH');
  text('brand-last', language === 'ru' ? 'ФРОНТ' : 'FRONT');
  for (const key of ['pause', 'mic', 'clock', 'preview']) label(key, t(key));
  $('battlefield').setAttribute('aria-label', t('battle'));
  $('minimap').setAttribute('aria-label', t('mapCamera'));
  $('console').setAttribute('aria-label', t('terminal'));
  for (const button of document.querySelectorAll('[data-do="menu"]'))
    button.setAttribute('aria-label', t('menu'));
  for (const button of document.querySelectorAll('[data-do="resetCamera"]'))
    button.setAttribute('aria-label', t('resetCamera'));
  for (const button of document.querySelectorAll('[type="submit"]'))
    button.setAttribute('aria-label', t('send'));
  input.placeholder = t('placeholder');
  input.setAttribute('aria-label', t('input'));
  refreshMessage();
  populateSuggestions();
}

function refreshMessage() {
  tell(message.key, ...message.args);
}

function populateSuggestions() {
  const make = (keys) =>
    keys
      .map((key) => `<button data-order="${key}">${escape(t(key))}</button>`)
      .join('');
  $('suggestions').innerHTML = make(['armorOrder', 'gunOrder', 'rangeOrder']);
  $('tactic-suggestions').innerHTML = make([
    'advanceOrder',
    'holdOrder',
    'rangeOrder',
    'flankOrder',
    'retreatOrder',
    'guardOrder',
  ]);
}

function setTab(selected, focus = false) {
  tab = selected;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    $('view-' + button.dataset.tab).hidden = !active;
    if (active && focus) button.focus();
  }
  updateUI();
}

const project = () =>
  proposal?.action.type === 'design'
    ? { ...game.economy[0].design, ...proposal.action.parts }
    : game.economy[0].design;
const localizedPart = (slot, part) =>
  PARTS[slot][part][language === 'ru' ? 'name' : language];
const displayCost = (cost) =>
  t('cost', number(cost.metal), number(cost.parts)) +
  (cost.crystals ? t('costCrystal', number(cost.crystals)) : '');
const modelName = (design) =>
  design.armor === 'front' &&
  design.chassis === 'light' &&
  design.weapon === 'cannon'
    ? localizedPart('chassis', 'medium')
    : localizedPart('chassis', design.chassis);

function updateDesign() {
  const baseline = game.economy[0].design;
  const design = project();
  const rules = game.rules(0);
  const old = calculate(baseline, rules);
  const candidate = calculate(design, rules);
  const preview = proposal?.action.type === 'design';
  text(
    'project-label',
    t(preview ? 'newModel' : 'currentModel').toLocaleUpperCase(language),
  );
  text('model-name', modelName(design));
  for (const [field, maximum, digits] of [
    ['hp', 300, 0],
    ['dps', 47, 0],
    ['speed', 8, 1],
    ['range', 25, 0],
  ]) {
    const changed = old[field] !== candidate[field];
    const delta = Number((candidate[field] - old[field]).toFixed(digits || 1));
    text(
      field + '-stat',
      changed
        ? `${number(candidate[field], digits)}  ${delta >= 0 ? '+' : '−'}${number(Math.abs(delta), 1)}`
        : number(candidate[field], digits),
    );
    $(field + '-stat').classList.toggle('negative', changed && delta < 0);
    $(field + '-bar').style.width =
      `${Math.min(100, (candidate[field] / maximum) * 100)}%`;
    $(field + '-compare').style.left =
      `${Math.min(100, (old[field] / maximum) * 100)}%`;
    $(field + '-compare').style.display = preview ? 'block' : 'none';
  }
  const signature = JSON.stringify([design, language, game.level >= 4]);
  if ($('part-row').dataset.now !== signature) {
    $('part-row').dataset.now = signature;
    $('part-row').innerHTML = Object.entries(design)
      .filter(([slot]) => slot !== 'sensor' || game.level >= 4)
      .map(
        ([slot, part]) =>
          `<button class="part-button" data-part="${slot}" aria-label="${escape(t(slot + 'Part'))}" title="${escape(t(slot + 'Part'))}"><span data-icon="${slot}">${icon(slot)}</span><span>${escape(localizedPart(slot, part))}</span></button>`,
      )
      .join('');
  }
}

function updateProduction() {
  const economy = game.economy[0];
  const frames = game.buildings.filter(
    (building) =>
      building.team === 0 && building.hp > 0 && building.construction,
  );
  text('queue-count', economy.queue.length + ' / ' + MAX_QUEUE);
  const signature = JSON.stringify([
    economy.queue.map((batch) => [batch.id, batch.remaining]),
    frames.map((frame) => frame.id),
    game.level,
    buildZone,
    crew,
    language,
    game.spectator,
  ]);
  if (productionSignature !== signature) {
    productionSignature = signature;
    $('queue-list').innerHTML = economy.queue.length
      ? economy.queue
          .map(
            (batch) =>
              `<div class="queue-item"><span>${escape(modelName(batch.design))} × ${batch.remaining}</span><button class="subtle" data-cancel-batch="${batch.id}" title="${escape(t('cancel'))}">×</button><i id="batch-${batch.id}"></i></div>`,
          )
          .join('')
      : `<p>${t('noQueue')}</p>`;
    $('production-actions').innerHTML = game.spectator
      ? ''
      : `<button class="subtle" data-do="worker">+ ${t('worker')} · 65</button>${game.level >= 4 ? `<button class="subtle" data-do="reserve">${t('reserve')} · <span id="current-reserve"></span></button>` : ''}`;
    const available = Object.entries(BUILDINGS).filter(
      ([, data]) => game.level >= data.min,
    );
    $('build-list').innerHTML =
      !available.length || game.spectator
        ? ''
        : `<div class="build-options"><label>${t('construction')} <select id="build-zone">${['base', 'front', 'north', 'south'].map((zone) => `<option value="${zone}" ${zone === buildZone ? 'selected' : ''}>${t(zone === 'front' ? 'frontSite' : zone)}</option>`).join('')}</select></label><label><select id="build-crew"><option value="1" ${crew === 1 ? 'selected' : ''}>× 1</option><option value="2" ${crew === 2 ? 'selected' : ''}>× 2</option></select> ${t('workers')}</label></div><div class="build-buttons">${available.map(([name, data]) => `<button class="subtle" data-build="${name}" title="${escape(displayCost(data))}">${t(name)}</button>`).join('')}</div>`;
    $('construction-list').innerHTML = frames
      .map(
        (building) =>
          `<div class="queue-item"><span>${t(building.kind)} · <b id="frame-progress-${building.id}"></b></span><button class="subtle" data-cancel-build="${building.id}" title="${escape(t('cancel'))}">×</button><i id="frame-${building.id}"></i></div>`,
      )
      .join('');
  }
  if ($('current-reserve')) text('current-reserve', economy.reserve);
  for (const batch of economy.queue) {
    const bar = $('batch-' + batch.id);
    if (bar)
      bar.style.width = `${((batch.count - batch.remaining + batch.elapsed / batch.stats.seconds) / batch.count) * 100}%`;
  }
  for (const frame of frames) {
    const fraction = Math.min(
      1,
      frame.construction.progress / frame.construction.cost.seconds,
    );
    const bar = $('frame-' + frame.id);
    if (!bar) continue;
    bar.style.width = `${fraction * 100}%`;
    text('frame-progress-' + frame.id, `${Math.round(fraction * 100)}%`);
  }
}

function updateUI() {
  const economy = game.economy[0];
  text('metal', number(economy.metal));
  text('parts', number(economy.parts));
  text('power', `${economy.draw} / ${economy.capacity}`);
  text('crystals', number(economy.crystals));
  $('crystal-resource').hidden = game.level < 4;
  text(
    'army',
    `${pad(game.units.filter((unit) => unit.team === 0).length)} / ${UNIT_CAP}`,
  );
  text('clock', time(game.time));
  text(
    'level-number',
    game.level ? t('operation', pad(game.level)) : t('sandboxLabel'),
  );
  text(
    'mission-name',
    t(game.level > 7 ? 'endless' : 'level' + (game.level || 1)),
  );
  const fraction = [0, 1].map((team) =>
    Math.max(0, game.hq(team).hp / game.hq(team).maxHp),
  );
  const split = (fraction[0] / (fraction[0] + fraction[1])) * 100;
  $('ally-front').style.width = split + '%';
  $('foe-front').style.width = 100 - split + '%';
  $('paused-banner').hidden = !paused || modal.open || !!game.result;
  const nextIcon = paused ? 'play' : 'pause';
  if ($('pause').dataset.currentIcon !== nextIcon) {
    $('pause').firstElementChild.innerHTML = icon(nextIcon);
    $('pause').dataset.currentIcon = nextIcon;
  }
  label('pause', t(paused ? 'resume' : 'pause'));
  const plan = economy.plan;
  if (tab === 'tactics') {
    const radar = game.active(0, 'radar').some((building) => building.powered);
    const sensed = radar
      ? game.units.filter((unit) => unit.team === 1).length
      : Array.from(game.intel[0].values()).filter(
          (contact) => contact.kind === 'unit',
        ).length;
    const production = game.economy[1].queue[0]?.design;
    $('recon-info').hidden = !game.map.fog;
    text(
      'recon-info',
      radar
        ? t('radarRecon', sensed, production ? modelName(production) : '—')
        : t('recon', sensed),
    );
  }
  text('active-plan', t(plan.id));
  text(
    'tactical-info',
    t(
      'tacticInfo',
      t(plan.formation),
      t(plan.priority),
      Math.round(plan.retreat * 100),
    ),
  );
  text(
    'batch-cost',
    displayCost(game.batchCost(0, BATCH_SIZE)) +
      ' · ' +
      t(
        'seconds',
        number(
          calculate(economy.design, game.rules(0)).seconds * BATCH_SIZE,
          1,
        ),
      ),
  );
  for (const control of document.querySelectorAll(
    '[data-do="deploy"], #command-form button, #instruction',
  ))
    control.disabled = game.spectator || !!game.result;
  if (tab === 'production') updateProduction();
  updateDesign();
  updateProposal();
}

function describe(action) {
  switch (action.type) {
    case 'design': {
      const stats = calculate(project(), game.rules(0));
      const total = game.batchCost(0, 3, project());
      return (
        t(
          'massInfo',
          stats.mass,
          stats.draw,
          stats.output,
          stats.volume,
          stats.capacity,
          stats.heat,
          stats.cooling,
        ) +
        ' · ' +
        t('batch') +
        ' ' +
        displayCost(total) +
        ' · ' +
        t('seconds', number(stats.seconds * 3, 1))
      );
    }
    case 'tactic':
      return t(action.plan);
    case 'produce':
      return `× ${action.count} · ${displayCost(game.batchCost(0, action.count))}`;
    case 'worker':
      return t('worker') + ' · 65';
    case 'build':
      return (
        t(action.building) +
        ' · ' +
        displayCost(BUILDINGS[action.building]) +
        ' · ' +
        t('seconds', BUILDINGS[action.building].seconds)
      );
    case 'reserve':
      return t('reserve') + ' · ' + action.amount;
    default:
      return '';
  }
}

function updateProposal() {
  $('confirmation').hidden = !proposal;
  $('voice-text').hidden = !voiceText;
  if (voiceText) text('voice-text', t('voiceText', voiceText));
  $('suggestions').hidden = !!proposal || tab !== 'design';
  if (!proposal) return;
  text('proposal-meta', describe(proposal.action));
  text(
    'confirm-label',
    t(
      ['design', 'tactic', 'reserve'].includes(proposal.action.type)
        ? 'apply'
        : 'confirm',
    ),
  );
}

function welcomeProposal(action, compromise = null) {
  proposal = { action };
  if (action.type === 'design') setTab('design');
  if (action.type === 'tactic') setTab('tactics');
  if (['build', 'produce', 'worker'].includes(action.type))
    setTab('production');
  if (compromise)
    tell('compromise', t(compromise === 'power' ? 'powerLimit' : compromise));
  else if (action.type === 'design') tell('proposal');
  else if (action.type === 'tactic') tell('proposedTactic', t(action.plan));
  else tell('proposedOrder');
  updateUI();
}

async function order(raw) {
  if (game.spectator || game.result) return;
  const command = raw.trim();
  if (voiceText !== command) voiceText = '';
  if (!command) {
    input.focus();
    return;
  }
  const sequence = ++commandVersion;
  proposal = null;
  input.value = command;
  tell('working');
  updateUI();
  try {
    const response = await interpret(game, command, { language });
    if (sequence !== commandVersion) return;
    if (response.action) welcomeProposal(response.action, response.compromise);
    else reject(response.issue);
  } catch (error) {
    console.error(error);
    if (sequence === commandVersion) reject('badAction');
  }
}

function reject(issue) {
  if (issue === 'clarify') tell('clarify');
  else tell('issue', t(issue === 'power' ? 'powerLimit' : issue));
}

function perform(action) {
  const result = game.execute(action);
  if (!result.ok) {
    reject(result.issue);
    return false;
  }
  switch (action.type) {
    case 'design':
      tell('acceptedDesign');
      break;
    case 'tactic':
      tell('acceptedTactic', t(action.plan));
      break;
    case 'produce':
      tell('queued');
      announce('queued');
      break;
    default:
      tell('accepted');
      break;
  }
  updateUI();
  return true;
}

function stopAudio() {
  if (recorder?.state === 'recording') recorder.stop();
}

async function toggleMic() {
  if (game.spectator || game.result) return;
  if (recorder?.state === 'recording') {
    stopAudio();
    return;
  }
  if (micPending || recorder) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    tell('micFailure');
    return;
  }
  micPending = true;
  const session = game;
  const recordingLanguage = language;
  const activeMatch = () => session === game && !game.result;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    if (!activeMatch()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const chunks = [];
    const capture = new MediaRecorder(stream);
    recorder = capture;
    let timer;
    const release = () => {
      clearTimeout(timer);
      stream.getTracks().forEach((track) => track.stop());
      $('mic').classList.remove('recording');
      label('mic', t('mic'));
    };
    capture.addEventListener('dataavailable', (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    capture.addEventListener(
      'error',
      () => {
        if (recorder !== capture) return;
        release();
        recorder = null;
        if (activeMatch()) tell('micFailure');
      },
      { once: true },
    );
    capture.addEventListener(
      'stop',
      async () => {
        if (recorder !== capture) return;
        release();
        if (!activeMatch()) {
          recorder = null;
          return;
        }
        const submittedVersion = commandVersion;
        const isCurrent = () =>
          activeMatch() && submittedVersion === commandVersion;
        tell('recognizing');
        try {
          const response = await fetch(
            '/api/transcribe?lang=' + recordingLanguage,
            {
              method: 'POST',
              body: new Blob(chunks, { type: capture.mimeType }),
            },
          );
          if (!response.ok) throw new Error('Transcription failed');
          const result = await response.json();
          if (!isCurrent()) return;
          if (!result.text) {
            tell('emptyVoice');
            return;
          }
          voiceText = result.text;
          input.value = result.text;
          await order(result.text);
        } catch {
          if (isCurrent()) tell('asrFailure');
        } finally {
          if (recorder === capture) recorder = null;
        }
      },
      { once: true },
    );
    capture.start();
    $('mic').classList.add('recording');
    label('mic', t('stopMic'));
    tell('recording');
    timer = setTimeout(stopAudio, 15000);
  } catch {
    stream?.getTracks().forEach((track) => track.stop());
    recorder = null;
    if (activeMatch()) tell('micFailure');
  } finally {
    micPending = false;
  }
}

function operations() {
  const list = Array.from({ length: Math.max(8, unlocked) }, (_, index) => {
    const level = index + 1;
    const available = level <= unlocked;
    return `<button class="operation" data-level="${level}" data-locked="${!available}" ${available ? '' : 'disabled'}><span>${pad(level)}</span><span>${t(level > 7 ? 'endless' : 'level' + level)}</span>${icon(available ? 'chevron' : 'lock')}</button>`;
  }).join('');
  showModal(
    'menu',
    `<div class="menu-heading"><h3>${t('campaign')}</h3><label><input id="observe-levels" type="checkbox"> ${t('spectator')}</label></div><div class="operations">${list}</div><p>${t('help')}</p><button class="operation" data-level="0"><span>${t('sandbox')}</span>${icon('chevron')}</button>`,
    `<button class="subtle" data-do="retry">${t('retry')}</button><button class="subtle" data-do="speed">${t('speed')} ×${speed}</button><select id="language-select" aria-label="${t('language')}">${LANGS.map((lang, index) => `<option value="${lang}" ${lang === language ? 'selected' : ''}>${['Русский', 'English', 'Italiano'][index]}</option>`).join('')}</select>`,
  );
}

function showModal(key, body, actions = '', title = t(key)) {
  modal.innerHTML = `<div class="modal-title"><h2>${escape(title)}</h2><button class="icon-button" data-do="close" aria-label="${t('close')}">${icon('close')}</button></div><div class="modal-content">${body}</div>${actions ? `<div class="menu-footer">${actions}</div>` : ''}`;
  if (!modal.open) modal.showModal();
  modal.setAttribute('aria-label', title);
  updateUI();
}

function partPicker(slot) {
  const active = game.economy[0].design[slot];
  const options = Object.keys(PARTS[slot])
    .map((part) => {
      const action = { type: 'design', parts: { [slot]: part } };
      const issue = game.validate(action);
      return `<button class="operation" data-slot="${slot}" data-choice="${part}"><span>${escape(localizedPart(slot, part))}</span><span>${issue ? escape(t(issue === 'power' ? 'powerLimit' : issue)) : icon(part === active ? 'check' : 'chevron')}</span></button>`;
    })
    .join('');
  showModal('part', options, '', t(slot + 'Part'));
}

function finish() {
  stopAudio();
  const won = game.result === 'victory';
  if (won && !game.spectator && game.level && game.level >= unlocked) {
    unlocked = game.level + 1;
    save('progress', unlocked);
  }
  const economy = game.economy[0];
  showModal(
    game.result,
    `<p>${t(won ? 'won' : 'lost')}</p><p>${t('score', time(game.time), number(economy.mined), economy.lost, economy.kills)}</p>`,
    `<button class="subtle" data-do="menu">${t('menu')}</button><button class="subtle" data-do="retry">${t('retry')}</button>${won && game.level && !game.spectator ? `<button class="primary" data-level="${game.level + 1}">${t('next')}</button>` : ''}`,
  );
}

function start(level = 0, spectator = false) {
  stopAudio();
  commandVersion++;
  if (modal.open) modal.close();
  game = new Game({ level, spectator });
  renderer.focus = null;
  paused = false;
  proposal = null;
  lastEvent = null;
  productionSignature = '';
  buildZone = 'base';
  voiceText = '';
  input.value = '';
  tell(spectator ? 'idleSpectator' : 'greeting');
  setTab('design');
}

function togglePause() {
  if (game.result) return;
  paused = !paused;
  updateUI();
}

$('command-form').addEventListener('submit', (event) => {
  event.preventDefault();
  order(input.value);
});
modal.addEventListener('close', updateUI);
$('minimap').addEventListener('click', (event) => {
  const bounds = $('minimap').getBoundingClientRect();
  renderer.focus = Math.max(
    12,
    Math.min(88, ((event.clientX - bounds.left) / bounds.width) * 100),
  );
});
$('minimap').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Home') renderer.focus = null;
  else
    renderer.focus = Math.min(
      88,
      Math.max(
        12,
        (renderer.focus ?? 50) + (event.key === 'ArrowLeft' ? -8 : 8),
      ),
    );
});
document.addEventListener('change', (event) => {
  if (
    event.target.id === 'language-select' &&
    LANGS.includes(event.target.value)
  ) {
    language = event.target.value;
    t = translator(language);
    save('language', language);
    tell(game.spectator ? 'idleSpectator' : 'greeting');
    translate();
    operations();
  }
  if (event.target.id === 'observe-levels') {
    for (const button of modal.querySelectorAll('[data-locked="true"]'))
      button.disabled = !event.target.checked;
  }
  if (event.target.id === 'build-zone') {
    buildZone = event.target.value;
    updateProduction();
  }
  if (event.target.id === 'build-crew') {
    crew = Number(event.target.value);
    updateProduction();
  }
});
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const data = button.dataset;
  if (data.tab) setTab(data.tab);
  if (data.order) order(t(data.order));
  if (data.part && !game.spectator && !game.result) partPicker(data.part);
  if (data.level !== undefined)
    start(Number(data.level), $('observe-levels')?.checked ?? false);
  if (data.choice) {
    const action = { type: 'design', parts: { [data.slot]: data.choice } };
    const issue = game.validate(action);
    modal.close();
    if (issue) reject(issue);
    else welcomeProposal(action);
  }
  if (data.build) {
    const action = {
      type: 'build',
      building: data.build,
      workers: crew,
      site: buildZone,
    };
    const issue = game.validate(action);
    if (issue) reject(issue);
    else welcomeProposal(action);
  }
  if (data.cancelBatch)
    perform({ type: 'cancelBatch', id: Number(data.cancelBatch) });
  if (data.cancelBuild)
    perform({ type: 'cancelBuild', id: Number(data.cancelBuild) });
  switch (data.do) {
    case 'menu':
      operations();
      break;
    case 'close':
      modal.close();
      break;
    case 'pause':
      togglePause();
      break;
    case 'deploy':
      if (proposal) {
        $('confirm-label').focus();
        break;
      }
      perform({ type: 'produce', count: BATCH_SIZE });
      break;
    case 'worker':
      perform({ type: 'worker' });
      break;
    case 'reserve':
      input.value =
        language === 'ru'
          ? 'резерв кристаллов 50'
          : language === 'it'
            ? 'riserva cristalli 50'
            : 'crystal reserve 50';
      input.focus();
      input.select();
      break;
    case 'confirm':
      if (proposal) {
        const action = proposal.action;
        if (perform(action)) {
          proposal = null;
          input.value = '';
          voiceText = '';
          updateUI();
        }
      }
      break;
    case 'cancel':
      proposal = null;
      commandVersion++;
      tell('canceled');
      updateUI();
      break;
    case 'refine':
      proposal = null;
      commandVersion++;
      input.focus();
      input.select();
      updateUI();
      break;
    case 'mic':
      toggleMic();
      break;
    case 'resetCamera':
      renderer.focus = null;
      break;
    case 'retry':
      start(game.level, game.spectator);
      break;
    case 'speed':
      speed = speed === 1 ? 2 : speed === 2 ? 4 : 1;
      operations();
      break;
  }
});
document.addEventListener('keydown', (event) => {
  if (
    event.target.matches('[role="tab"]') &&
    ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
  ) {
    const names = ['design', 'tactics', 'production'];
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? 2
          : (names.indexOf(tab) + (event.key === 'ArrowLeft' ? 2 : 1)) % 3;
    event.preventDefault();
    setTab(names[index], true);
    return;
  }
  if (
    event.code === 'Space' &&
    !modal.open &&
    !event.target.matches('button,input,select')
  ) {
    event.preventDefault();
    togglePause();
  }
});

let previous = performance.now();
let carry = 0;
let paintAt = 0;
let uiAt = 0;
function animate(now) {
  const dt = Math.min(0.25, (now - previous) / 1000);
  previous = now;
  const wasFinished = !!game.result;
  if (!paused && !modal.open && !wasFinished) {
    carry += dt * speed * 0.83;
    while (carry >= STEP) {
      game.step();
      carry -= STEP;
      if (game.result) break;
    }
  }
  if (!wasFinished && game.result) finish();
  if (now - paintAt >= 28) {
    renderer.draw(game);
    paintPreview($('preview'), project());
    paintPortrait($('portrait'));
    paintAt = now;
  }
  if (now - uiAt >= 180) {
    updateUI();
    const event = game.events[0];
    if (event && lastEvent !== event) {
      lastEvent = event;
      if (event.team === 0 && event.type === 'recovery') announce('recovery');
      if (event.team === 0 && event.type === 'built')
        announce('built', t(event.building));
    }
    uiAt = now;
  }
  requestAnimationFrame(animate);
}
paintIcons();
translate();
setTab('design');
requestAnimationFrame(animate);

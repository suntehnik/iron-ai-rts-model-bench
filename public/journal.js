const source = document.querySelector('#log-source');
const search = document.querySelector('#log-search');
const status = document.querySelector('#log-status');
const entries = document.querySelector('#log-entries');
const previous = document.querySelector('#log-prev');
const next = document.querySelector('#log-next');
const pageSize = 30;
let records = [];
let page = 0;
let request;

function entryLabel(event) {
  const part = event.payload ?? event.item ?? event.part ?? event;
  const type = [event.type, part.type, part.tool ?? part.name ?? part.role]
    .filter((value) => typeof value === 'string').filter((value, i, all) => all.indexOf(value) === i);
  return type.join(' · ') || event.source || 'Запись';
}

function render() {
  const query = search.value.trim().toLocaleLowerCase();
  const matches = query ? records.filter(({ line }) => line.toLocaleLowerCase().includes(query)) : records;
  const pages = Math.ceil(matches.length / pageSize);
  const start = page * pageSize;
  entries.replaceChildren();
  previous.disabled = page === 0;
  next.disabled = page + 1 >= pages;
  status.textContent = matches.length
    ? `Записи ${start + 1}–${Math.min(start + pageSize, matches.length)} из ${matches.length.toLocaleString('ru')}`
    : 'Совпадений нет';

  for (const { line, number } of matches.slice(start, start + pageSize)) {
    const event = source.value.endsWith('.jsonl') ? JSON.parse(line) : null;
    const label = event ? entryLabel(event) : line.slice(0, 120);
    const time = event?.timestamp ?? event?.created_at;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const heading = document.createElement('span');
    const index = document.createElement('small');
    index.textContent = `#${number}`;
    heading.textContent = typeof time === 'string' ? `${label} · ${time}` : label;
    summary.append(index, heading);
    details.append(summary);
    details.addEventListener('toggle', () => {
      if (!details.open || details.querySelector('pre')) return;
      const display = document.createElement('pre');
      display.textContent = event ? JSON.stringify(event, null, 2) : line;
      details.append(display);
    });
    entries.append(details);
  }
}

async function load() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  entries.replaceChildren();
  status.textContent = 'Загрузка журнала…';
  previous.disabled = true;
  next.disabled = true;
  search.disabled = true;
  search.value = '';
  page = 0;
  try {
    const response = await fetch(source.value, { signal: controller.signal });
    if (!response.ok) throw new Error('Журнал недоступен');
    const text = await response.text();
    if (controller.signal.aborted) return;
    records = text.split(/\r?\n/).map((line, i) => ({ line, number: i + 1 })).filter(({ line }) => line.trim());
    search.disabled = false;
    render();
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = 'Не удалось открыть журнал. Попробуйте выбрать его ещё раз или скачайте файл.';
  }
}

source.addEventListener('change', load);
search.addEventListener('input', () => { page = 0; render(); });
previous.addEventListener('click', () => { page--; render(); status.scrollIntoView({ block: 'nearest' }); });
next.addEventListener('click', () => { page++; render(); status.scrollIntoView({ block: 'nearest' }); });
load();

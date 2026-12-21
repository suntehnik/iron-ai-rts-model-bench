import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('start, command, preview, confirm, pause, campaign and restart in a DOM stub', async () => {
  const elements = new Map(),
    events = {};
  function el(selector) {
    if (!elements.has(selector))
      elements.set(selector, {
        style: {},
        hidden: false,
        dataset: {},
        classList: { toggle() {}, add() {}, remove() {} },
        querySelector: (q) => el(selector + ' ' + q),
        getContext() {
          return new Proxy(
            {
              canvas: this,
              createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
              getImageData: () => ({ data: [] }),
              createRadialGradient: () => ({ addColorStop() {} }),
            },
            { get: (target, k) => target[k] || (() => {}) },
          );
        },
        focus() {},
        blur() {},
        closest() {
          return this;
        },
        click() {
          this.onclick?.();
        },
      });
    return elements.get(selector);
  }
  const standalone = process.env.STANDALONE === '1';
  const html = fs.readFileSync(standalone ? 'dist/robofront.html' : 'index.html', 'utf8');
  for (const match of html.matchAll(/id="(\w+)"/g)) el('#' + match[1]);
  let frame;
  Object.assign(globalThis, {
    innerWidth: 1366,
    innerHeight: 768,
    devicePixelRatio: 1,
    window: { addEventListener() {} },
    document: {
      querySelector: el,
      querySelectorAll: () => [],
      createElement: () => el(Math.random()),
      addEventListener: (k, v) => (events[k] = v),
    },
    Image: class {
      async decode() {}
    },
    requestAnimationFrame: (f) => (frame = f),
  });
  const act = (id) =>
    events.click({
      target: {
        closest() {
          return { dataset: { act: id } };
        },
      },
    });
  if (standalone) {
    const tmp = fs.mkdtempSync(join(tmpdir(), 'standalone-')),
      file = join(tmp, 'bundle.mjs');
    try {
      assert(!html.includes('assets/atlas.png'));
      assert(!html.includes('assets/fonts/'));
      const js = html.split('<script type="module">')[1].split('</script>')[0];
      fs.writeFileSync(file, js);
      await import(pathToFileURL(file));
    } finally {
      fs.rmSync(tmp, { recursive: true });
    }
  } else await import('../main.js');
  frame(260);
  assert.equal(el('#clock').textContent, '00:00');
  el('#text').value = 'усиль переднюю броню и поставь дальнюю пушку';
  el('#command').onsubmit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(el('#panel').innerHTML, /Конструктор/);
  act('confirm');
  frame(550);
  assert.match(el('#modelName').textContent, /М-2/);
  el('#pause').click();
  el('#level').click();
  assert.match(el('#modal').innerHTML, /Крепость/);
  act('level1');
  frame(800);
  assert.match(el('#level span').textContent, /Учебный/);
  el('#orders').click();
  assert.match(el('#panel').innerHTML, /Тактический/);
  act('confirm');
  act('restart');
  frame(1200);
  el('#factory').click();
  act('build');
  assert.match(el('#panel').innerHTML, /Строительство/);
  act('confirm');
  for (let i = 1; i <= 16; i++) frame(1200 + 180 * i);
  el('#menu').click();
  act('wallet');
  assert.match(el('#modal').innerHTML, /Тестовые монеты/);
  act('campaign');
  act('watch7');
  frame(5100);
  assert.equal(el('#deck').hidden, true);
  act('level0');
  frame(5500);
  assert.equal(el('#deck').hidden, false);
});

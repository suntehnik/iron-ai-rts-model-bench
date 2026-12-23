// Агенты: уточнение, компромисс, отмена, микрофон (фиксированный ASR), реестр монет, повтор после сбоя, лимит, язык.
import { withApp, check, shot } from './lib.mjs';

const url = (base, extra = '') => `${base}?start=arena&llm=fixed&asr=fixed&lang=ru&seed=7&rate=0.02${extra}`;
async function say(page, text) {
  await page.fill('[data-testid=cmd-input]', text);
  await page.click('[data-testid=cmd-send]');
}
const rts = (page, fn) => page.evaluate(fn);

export default async function run() {
  await withApp(async ({ page, base }) => {
    await page.goto(url(base));
    await page.waitForSelector('[data-testid=topbar]');

    // 1. неясная фраза → вопрос, предложения нет
    await say(page, 'Сделай что-нибудь непонятное');
    await page.waitForFunction(() => document.querySelector('[data-testid=log]').textContent.includes('Что именно улучшить'), null, { timeout: 5000 });
    check('неясная команда → уточняющий вопрос', (await rts(page, () => window.__rts.mgr.proposal)) === null);

    // 2. противоречивый запрос → компромисс
    const d0 = await rts(page, () => JSON.stringify(window.__rts.mgr.activeDesign));
    await say(page, 'Дальнобойная пушка с большим запасом брони, но не дороже 5%');
    await page.waitForSelector('[data-testid=confirm-card]:not(.hidden)', { timeout: 5000 });
    const card = await page.textContent('[data-testid=confirm-card]');
    check('противоречие показано (компромисс или предупреждение)', (await page.$('[data-testid=alt-offer]')) !== null || /не удалось|лимит|превыша|не достиг/i.test(card), card);
    await shot(page, 'agents-conflict');
    if (await page.$('[data-testid=alt]')) {
      await page.click('[data-testid=alt]');
      await page.waitForTimeout(200);
    }
    // 3. отмена
    await page.click('[data-testid=cancel]');
    await page.waitForTimeout(200);
    check('отмена скрывает карточку', await page.$eval('[data-testid=confirm-card]', (e) => e.classList.contains('hidden')));
    check('отмена не меняет конструкцию', (await rts(page, () => JSON.stringify(window.__rts.mgr.activeDesign))) === d0);

    // 4. микрофон (фиксированный ASR вместо распознавания)
    await page.click('[data-testid=mic]');
    await page.waitForSelector('[data-testid=confirm-card]:not(.hidden)', { timeout: 8000 });
    const bubble = await page.textContent('[data-testid=bubble]');
    check('распознанная фраза показана в пузыре', /Усиль броню/.test(bubble), bubble);
    await shot(page, 'agents-mic');
    await page.click('[data-testid=cancel]');

    // 5. реестр монет: сумма по сервисам = итог, есть ASR и LLM
    await page.click('[data-testid=coin-panel]').catch(() => {});
    const led = await rts(page, () => {
      const l = window.__rts.ledger;
      const sum = Object.values(l.usage).reduce((a, u) => a + u.coins, 0);
      return { spent: l.spent, sum, bal: l.balance, asr: l.usage.asr?.calls, llm: l.usage.llmProd.calls };
    });
    check('в реестре есть LLM и ASR', led.llm >= 2 && led.asr >= 1, JSON.stringify(led));
    check('сумма по сервисам = итог', Math.abs(led.sum - led.spent) < 1e-6, JSON.stringify(led));
    check('баланс = лимит − траты', Math.abs(100 - led.spent - led.bal) < 1e-6, JSON.stringify(led));

    // 6. сбой сети → повтор без двойного списания
    const before = await rts(page, () => ({ c: window.__rts.ledger.usage.llmProd.calls, s: window.__rts.ledger.spent, p: window.__rts.provider.calls }));
    await rts(page, () => { window.__rts.provider.failNext = 1; });
    await say(page, 'Выпусти партию из 3');
    await page.waitForSelector('[data-testid=confirm-card]:not(.hidden)', { timeout: 8000 });
    const after = await rts(page, () => ({ c: window.__rts.ledger.usage.llmProd.calls, s: window.__rts.ledger.spent, p: window.__rts.provider.calls, f: window.__rts.ledger.usage.llmProd.failed }));
    check('провайдер вызывался дважды (повтор)', after.p - before.p === 2, JSON.stringify({ before, after }));
    check('списано за один успешный вызов', after.c - before.c === 1 && after.s > before.s, JSON.stringify({ before, after }));
    await page.click('[data-testid=cancel]');

    // 7. язык
    await page.click('[data-testid=lang]');
    await page.waitForTimeout(150);
    const lang1 = await rts(page, () => window.__rts.settings.lang);
    check('язык переключается', lang1 !== 'ru', lang1);
    const topEn = await page.textContent('[data-testid=designer]');
    check('интерфейс на другом языке', !/БРОНЯ/.test(topEn), topEn.slice(0, 80));
    await shot(page, 'agents-lang');
  });

  // 8. исчерпание лимита → баннер + автопилот; отдельный матч
  await withApp(async ({ page, base }) => {
    await page.goto(url(base, '&limit=0.12'));
    await page.waitForSelector('[data-testid=topbar]');
    await say(page, 'Больше брони, меньше скорости');
    await page.waitForSelector('[data-testid=confirm-card]:not(.hidden)', { timeout: 8000 });
    await page.click('[data-testid=cancel]');
    await say(page, 'Выпусти партию из 3');
    await page.waitForTimeout(1500);
    await say(page, 'Выпусти партию из 2');
    await page.waitForSelector('[data-testid=autopilot-offer]', { timeout: 8000 });
    await shot(page, 'agents-exhausted');
    check('при исчерпании лимита предложен автопилот', true);
    await page.click('[data-testid=autopilot-offer]');
    await page.waitForTimeout(300);
    check('автопилот включён', await rts(page, () => window.__rts.mgr.autopilot !== null));
  });
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(() => console.log('OK'), (e) => { console.error(e.message); process.exit(1); });

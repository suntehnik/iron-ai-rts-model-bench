// Сквозной сценарий прототипа (раздел 8 брифа) с фиксированными ответами LLM (без сети).
import { withApp, check, shot } from './lib.mjs';

export default async function run() {
  await withApp(async ({ page, base }) => {
    await page.goto(base + '?start=arena&llm=fixed&lang=ru&seed=3');
    await page.waitForSelector('[data-testid=topbar]');
    await page.waitForTimeout(1200);
    const top0 = await page.textContent('[data-testid=topbar]');
    check('верхняя панель показывает ресурсы', /кВт/.test(top0) && /\d+\/30/.test(top0), top0);

    const armor0 = await page.evaluate(() => window.__rts.mgr.activeDesign.armor);
    await page.fill('[data-testid=cmd-input]', 'Больше брони, меньше скорости');
    await page.click('[data-testid=cmd-send]');
    await page.waitForSelector('[data-testid=confirm-card]:not(.hidden)', { timeout: 5000 });
    const card = await page.textContent('[data-testid=confirm-card]');
    check('карточка содержит изменения, цену и время', /Итого/.test(card) && /Время/.test(card) && /Стоимость/.test(card), card);
    check('до подтверждения активная конструкция не изменена', (await page.evaluate(() => window.__rts.mgr.activeDesign.armor)) === armor0);
    await shot(page, 'proto-confirm');

    await page.click('[data-testid=launch]');
    await page.waitForTimeout(300);
    const armor1 = await page.evaluate(() => window.__rts.mgr.activeDesign.armor);
    check('после подтверждения броня изменилась', armor1 !== armor0, `${armor0} → ${armor1}`);

    // ускоряем и ждём выхода партии из фабрики
    await page.click('[data-testid=speed-4]');
    await page.waitForFunction(() => window.__rts.game.units.filter((u) => u.side === 0 && u.kind === 'robot').length >= 4, null, { timeout: 90000 });
    const designs = await page.evaluate(() => [...new Set(window.__rts.game.units.filter((u) => u.side === 0 && u.kind === 'robot').map((u) => u.design.armor))]);
    check('в игре роботы с новой бронёй', designs.includes(armor1), JSON.stringify(designs));
    await shot(page, 'proto-batch');

    // ждём конца матча (арена: два командира-правила)
    await page.waitForFunction(() => window.__rts.game.winner !== null, null, { timeout: 240000 });
    await page.waitForSelector('[data-testid=end-modal]:not(.hidden)', { timeout: 5000 });
    await shot(page, 'proto-end');
    check('показано окно итога матча', true);
  });
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(() => console.log('OK'), (e) => { console.error(e.message); process.exit(1); });

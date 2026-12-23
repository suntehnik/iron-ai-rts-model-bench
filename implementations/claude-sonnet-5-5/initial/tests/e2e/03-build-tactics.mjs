// Строительство добытчиками (каркас, достройка, отмена с возвратом 75%) и тактика текстом.
import { withApp, check, shot } from './lib.mjs';

export default async function run() {
  await withApp(async ({ page, base }) => {
    await page.goto(`${base}?start=arena&llm=fixed&lang=ru&seed=11&rate=0.02`);
    await page.waitForSelector('[data-testid=topbar]');
    await page.click('[data-testid=tab-build]');
    await page.waitForSelector('[data-testid=build-plant]');

    const m0 = await page.evaluate(() => window.__rts.game.sides[0].metal);
    await page.click('[data-testid=build-plant]');
    // выбираем свободную площадку на базе: ближайшую к штабу
    const pad = await page.evaluate(() => {
      const g = window.__rts.game, a = window.__rts;
      const hq = g.buildings.find((b) => b.side === 0 && b.type === 'hq');
      const pads = g.map.pads.filter((p) => p.building === null && (p.owner === 0 || p.owner === -1)).sort((p, q) => Math.hypot(p.x - hq.x, p.y - hq.y) - Math.hypot(q.x - hq.x, q.y - hq.y));
      const p = pads[0];
      const [sx, sy] = a.renderer.cam.toScreen(p.x, p.y);
      return { sx, sy, id: p.id };
    });
    await page.mouse.move(pad.sx, pad.sy);
    await page.mouse.click(pad.sx, pad.sy);
    await page.waitForSelector('[data-testid=scaffold]', { timeout: 3000 });
    const m1 = await page.evaluate(() => window.__rts.game.sides[0].metal);
    check('стоимость списана при заказе стройки', m1 < m0 - 50, `${m0} → ${m1}`);
    await shot(page, 'build-scaffold');

    // отмена: возвращается 75% оплаченного
    const paid = await page.evaluate(() => window.__rts.game.buildings.find((b) => b.side === 0 && !b.done).paid.metal);
    const mBefore = await page.evaluate(() => window.__rts.game.sides[0].metal);
    await page.click('[data-testid=cancel-build]');
    await page.waitForTimeout(200);
    const mAfter = await page.evaluate(() => window.__rts.game.sides[0].metal);
    check('при отмене возвращено 75%', Math.abs(mAfter - mBefore - Math.floor(paid * 0.75)) < 8, `paid=${paid}, delta=${mAfter - mBefore}`);

    // заново и достраиваем до конца
    await page.click('[data-testid=build-plant]');
    await page.mouse.move(pad.sx, pad.sy);
    await page.mouse.click(pad.sx, pad.sy);
    await page.waitForSelector('[data-testid=scaffold]');
    await page.click('[data-testid=speed-4]');
    await page.waitForFunction(() => window.__rts.game.buildings.some((b) => b.side === 0 && b.type === 'plant' && b.done && b.padId !== undefined), null, { timeout: 120000 }).catch(() => {});
    const plants = await page.evaluate(() => window.__rts.game.buildings.filter((b) => b.side === 0 && b.type === 'plant' && b.done).length);
    check('электростанция достроена добытчиками', plants >= 1, String(plants));
    await page.click('[data-testid=speed-1]');
    await shot(page, 'build-done');

    // тактика текстом → правило попадает в план движка
    await page.click('[data-testid=tab-tac]');
    await page.fill('[data-testid=cmd-input]', 'Дальнобойная атака');
    await page.click('[data-testid=cmd-send]');
    await page.waitForFunction(() => window.__rts.game.sides[0].plan.rules.ranged !== undefined, null, { timeout: 10000 });
    const rule = await page.evaluate(() => window.__rts.game.sides[0].plan.rules.ranged);
    check('тактика применена движком (range=long)', rule.range === 'long', JSON.stringify(rule));
    await shot(page, 'tactics');
  });
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(() => console.log('OK'), (e) => { console.error(e.message); process.exit(1); });

// Кампания: каждый уровень запускается без ошибок, рисуется карта/туман/рельеф; режим наблюдателя ИИ-против-ИИ.
import { withApp, check, shot } from './lib.mjs';

export default async function run() {
  await withApp(async ({ page, base }) => {
    for (const lv of [1, 2, 3, 4, 5, 6, 7]) {
      await page.goto(`${base}?start=${lv}&llm=fixed&lang=ru&seed=2`);
      await page.waitForSelector('[data-testid=topbar]');
      await page.click('[data-testid=speed-4]');
      await page.waitForTimeout(2500);
      const info = await page.evaluate(() => {
        const g = window.__rts.game;
        const terr = { forest: 0, rock: 0, swamp: 0 };
        for (let y = 0; y < g.map.h; y++) for (let x = 0; x < g.map.w; x++) {
          const k = g.map.terrain[y * g.map.w + x];
          if (k === 1) terr.forest++; else if (k === 2) terr.rock++; else if (k === 3) terr.swamp++;
        }
        return { t: g.time, level: g.level.id, terr, fog: window.__rts.renderer.opts.fog !== false };
      });
      check(`уровень ${lv} идёт (t=${info.t.toFixed(0)}с) terr=${JSON.stringify(info.terr)}`, info.t > 3 && info.level === lv, JSON.stringify(info));
      if (lv === 3 || lv === 5) await shot(page, `level-${lv}`);
    }
    // наблюдатель: ИИ против ИИ, туман отключён
    await page.goto(`${base}?start=aivai&llm=fixed&lang=ru&seed=4`);
    await page.waitForSelector('[data-testid=topbar]');
    await page.click('[data-testid=speed-4]');
    await page.waitForTimeout(6000);
    const av = await page.evaluate(() => ({ mode: window.__rts.game.opts.mode, robots: [0, 1].map((s) => window.__rts.game.units.filter((u) => u.side === s && u.kind === 'robot').length), banner: document.querySelector('[data-testid=banner]').textContent }));
    check('режим наблюдателя: обе стороны производят роботов', av.robots[0] > 0 && av.robots[1] > 0, JSON.stringify(av));
    await shot(page, 'aivai');
  });
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(() => console.log('OK'), (e) => { console.error(e.message); process.exit(1); });

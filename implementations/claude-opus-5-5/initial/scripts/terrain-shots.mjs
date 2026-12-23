import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.log('ERR', String(e)));
for (const [lv, x, y, z] of [[3, 42, 32, 1.0], [5, 40, 26, 1.0], [6, 70, 20, 1.0]]) {
  await page.goto(`http://127.0.0.1:4173/?level=${lv}&mode=aivsai`);
  await page.waitForTimeout(600);
  await page.evaluate(([x, y, z]) => { window.__game.fastForward(150); window.__renderer.centerOn(x, y); window.__renderer.cam.zoom = z; }, [x, y, z]);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `.cache/shots/terrain-l${lv}.png` });
}
await browser.close();

import { chromium } from 'playwright';
const out = process.argv[2] ?? '.cache/shots/closeup.png';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.log('ERR', String(e)));
await page.goto('http://127.0.0.1:4173/?level=0');
await page.waitForTimeout(800);
await page.evaluate(() => {
  const g = window.__game, w = g.world, cs = window.__sim.calcStats;
  const av = w.teams[0].available;
  const designs = [
    { name: 'A', chassis: 'heavy', armor: 'heavy', weapon: 'longcannon', drive: 'tracks', modules: ['cooler'] },
    { name: 'B', chassis: 'medium', armor: 'light', weapon: 'cannon', drive: 'wheels', modules: [] },
    { name: 'C', chassis: 'light', armor: 'none', weapon: 'laser', drive: 'wheels', modules: ['cooler'] },
    { name: 'D', chassis: 'heavy', armor: 'reactive', weapon: 'railgun', drive: 'tracks', modules: ['radar'] },
    { name: 'E', chassis: 'medium', armor: 'heavy', weapon: 'mg', drive: 'tracks', modules: ['battery'] },
    { name: 'F', chassis: 'heavy', armor: 'light', weapon: 'howitzer', drive: 'tracks', modules: [] },
  ];
  designs.forEach((d, i) => { w.spawnRobot(0, d, cs(d, av), 1, 42 + (i % 3) * 2.2, 31 + Math.floor(i / 3) * 2.5); w.spawnRobot(1, d, cs(d, av), 1, 52 + (i % 3) * 2.2, 27 + Math.floor(i / 3) * 2.5); });
  w.setTactics(0, { stance: 'hold' }); w.setTactics(1, { stance: 'hold' });
  g.fastForward(1.5);
  window.__renderer.centerOn(48, 29); window.__renderer.cam.zoom = 2.3; g.paused = false; g.speed = 1;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
await browser.close();

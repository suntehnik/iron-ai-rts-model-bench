// Visual check: multiple scenarios -> PNGs in given dir.
import { chromium } from 'playwright';
const dir = process.argv[2] ?? '.cache/shots';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const base = 'http://127.0.0.1:4173';
const center = `(() => { const g = window.__game; const r = g.world.units.filter(u => u.kind==='robot'); if (!r.length) return 0; let x=0,y=0; for (const u of r){x+=u.x;y+=u.y;} x/=r.length; y/=r.length; window.__center(x,y); return r.length; })()`;
async function scenario(name, level, ff, extra) {
  await page.goto(`${base}/?level=${level}`);
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__center = (x, y) => { const g = window.__game; g.hud && 0; }; });
  if (ff) console.log(name, await page.evaluate(`window.__game.fastForward(${ff})`));
  await page.evaluate(`window.__center = (x,y)=>window.__renderer.centerOn(x,y)`);
  if (extra) console.log(name, 'extra', await page.evaluate(extra));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${dir}/${name}.png` });
}
await scenario('l0-battle', 0, 210, center);
await scenario('l0-proposal', 0, 30, `(() => { window.__game.instruct(document.querySelector('.chips button:nth-child(3)').title, 'engineer'); return 1; })()`);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${dir}/l0-proposal2.png` });
await scenario('l4-fog', 4, 160, center);
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();

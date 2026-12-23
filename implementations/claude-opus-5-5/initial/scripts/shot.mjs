// Quick screenshot helper: node scripts/shot.mjs <url-path> <out.png> [waitMs] [evalJs]
import { chromium } from 'playwright';
const [, , path = '/', out = 'shot.png', wait = '3000', js = ''] = process.argv;
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://127.0.0.1:4173' + path);
await page.waitForTimeout(Number(wait));
if (js) { console.log('eval:', JSON.stringify(await page.evaluate(js))); await page.waitForTimeout(800); }
await page.screenshot({ path: out });
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();

// Запекает статичные спрайты в public/assets/*.png и atlas.json. Детерминированно: повторный запуск даёт те же файлы.
import { mkdirSync, writeFileSync } from 'node:fs';
import { renderInk } from '../src/render/ink.ts';
import { atlasJobs } from '../src/render/atlas-spec.ts';
import { blit, canvas, encodePng } from './png.ts';
import { pool } from './pool.ts';
interface R { w: number; h: number; ax: number; ay: number; data: Uint8ClampedArray }
const jobs = atlasJobs(), dir = new URL('../public/assets/', import.meta.url).pathname;
await pool<number, R>(import.meta.url, jobs.map((_, i) => i), (i) => {
  const j = jobs[i]!, s = renderInk(j.mesh(), j.opts);
  let x0 = s.w, y0 = s.h, x1 = 0, y1 = 0; // обрезаем прозрачные поля
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.data[(y * s.w + x) * 4 + 3]! > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(s.data.subarray(((y + y0) * s.w + x0) * 4, ((y + y0) * s.w + x0 + w) * 4), y * w * 4);
  return { w, h, ax: s.ax - x0, ay: s.ay - y0, data };
}, (res) => {
  mkdirSync(dir, { recursive: true });
  const meta: Record<string, [string, number, number, number, number, number, number]> = {};
  let bytes = 0;
  for (const sheet of [...new Set(jobs.map((j) => j.sheet))]) {
    const ids = jobs.map((_, i) => i).filter((i) => jobs[i]!.sheet === sheet).sort((a, b) => res[b]!.h - res[a]!.h || a - b), W = 2048;
    let x = 1, y = 1, row = 0;
    const at = new Map<number, [number, number]>();
    for (const i of ids) { const r = res[i]!; if (x + r.w + 1 > W) { x = 1; y += row + 2; row = 0; } at.set(i, [x, y]); x += r.w + 2; row = Math.max(row, r.h); }
    const c = canvas(W, y + row + 1, [0, 0, 0, 0]);
    for (const [i, [px, py]] of at) { const r = res[i]!; blit(c, r, px, py); meta[jobs[i]!.key] = [sheet, px, py, r.w, r.h, r.ax, r.ay]; }
    const png = encodePng(c.w, c.h, c.data); bytes += png.length;
    writeFileSync(dir + sheet + '.png', png);
    console.log(`${sheet}.png ${c.w}×${c.h}, ${(png.length / 1024).toFixed(0)} КБ, спрайтов ${ids.length}`);
  }
  writeFileSync(dir + 'atlas.json', JSON.stringify(meta));
  console.log(`Всего ${jobs.length} спрайтов, ${(bytes / 1048576).toFixed(1)} МБ`);
});

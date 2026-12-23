// Запускает все e2e-сценарии по очереди (каждый — отдельный Chromium и vite-сервер). Сеть не нужна: LLM и ASR — фиксированные.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const files = fs.readdirSync(dir).filter((f) => /^\d+-.*\.mjs$/.test(f)).sort();
let failed = 0;
for (const f of files) {
  const t0 = Date.now();
  console.log(`\n▶ ${f}`);
  try {
    const mod = await import(path.join(dir, f));
    await mod.default();
    console.log(`✔ ${f} (${((Date.now() - t0) / 1000).toFixed(1)} с)`);
  } catch (e) {
    failed++;
    console.error(`✘ ${f}: ${e.message}`);
  }
}
console.log(failed ? `\nПровалено сценариев: ${failed}/${files.length}` : `\nВсе сценарии пройдены: ${files.length}`);
process.exit(failed ? 1 : 0);

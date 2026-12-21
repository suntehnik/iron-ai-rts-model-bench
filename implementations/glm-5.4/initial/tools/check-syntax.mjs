// Syntax-check every source and test file.
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const files = [];
for (const dir of ['src', 'test', 'tools']) for (const f of readdirSync(dir)) if (f.endsWith('.js') || f.endsWith('.mjs')) files.push(join(dir, f));
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
// Every module must import cleanly (no top-level browser API usage outside main.js / ui.js / render.js canvas code paths).
for (const f of files.filter((x) => x.startsWith('src') && !x.endsWith('main.js'))) await import(new URL('../' + f, import.meta.url));
console.log(`checked ${files.length} files`);

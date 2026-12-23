// Bundles tests/*.test.ts with esbuild and runs them with the Node test runner.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, mkdirSync } from 'node:fs';
mkdirSync('.cache/tests', { recursive: true });
const files = readdirSync('tests').filter((f) => f.endsWith('.test.ts'));
await build({ entryPoints: files.map((f) => 'tests/' + f), bundle: true, platform: 'node', format: 'esm', outdir: '.cache/tests', outExtension: { '.js': '.mjs' }, logLevel: 'warning' });
const r = spawnSync(process.execPath, ['--test', ...files.map((f) => '.cache/tests/' + f.replace('.ts', '.mjs'))], { stdio: 'inherit' });
process.exit(r.status ?? 1);

// Bundles the headless balance runner with esbuild and executes it in Node.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync('.cache', { recursive: true });
await build({ entryPoints: ['tests/headless-cli.ts'], bundle: true, platform: 'node', format: 'esm', outfile: '.cache/headless.mjs', logLevel: 'warning' });
const r = spawnSync(process.execPath, ['.cache/headless.mjs', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);

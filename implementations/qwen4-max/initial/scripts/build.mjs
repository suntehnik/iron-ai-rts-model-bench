import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
// Browser bundle
await build({
  entryPoints: ['src/ui/main.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  outfile: 'dist/bundle.js',
  sourcemap: true,
  logLevel: 'info',
});
// Node bundle of the pure simulation (headless tests / balance runs)
await build({
  entryPoints: ['src/sim/index.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: 'dist/sim.mjs',
  logLevel: 'info',
});
// Node bundle of the mock LLM layer (tests)
await build({
  entryPoints: ['src/llm/mock.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  outfile: 'dist/llm.mjs',
  logLevel: 'info',
});
console.log('build ok');

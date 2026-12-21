// Minimal ambient declarations: the offline toolchain ships no @types/node.
declare module 'node:test' { const t: any; export default t; export const test: any, describe: any, it: any, before: any, after: any; }
declare module 'node:assert/strict' { const a: any; export default a; }
declare module 'node:fs' { const f: any; export default f; export const readFileSync: any, writeFileSync: any, existsSync: any, mkdirSync: any; }
declare module 'node:path' { const p: any; export default p; export const join: any, resolve: any, dirname: any; }
declare module 'node:url' { export const fileURLToPath: any; }
declare module 'node:child_process' { export const spawn: any, execFileSync: any; }
declare module 'node:http' { const h: any; export default h; }
declare const process: any;

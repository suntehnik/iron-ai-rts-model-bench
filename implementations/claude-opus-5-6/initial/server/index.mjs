// Раздаёт собранную игру из dist/ и локальный API. npm run build && npm start
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi, stopApi } from './api.mjs';
const root = fileURLToPath(new URL('../dist/', import.meta.url)), port = Number(process.env.PORT ?? 4173), host = process.env.HOST ?? '127.0.0.1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };
if (!existsSync(join(root, 'index.html'))) { console.error('Нет dist/. Сначала выполните: npm run build'); process.exit(1); }
const server = createServer(async (req, res) => {
  if (await handleApi(req, res)) return;
  let p; try { p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { res.writeHead(400).end(); return; }
  const f = join(root, p === '/' ? 'index.html' : p);
  if (!f.startsWith(root) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end('404'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', 'Cache-Control': p.startsWith('/js/') ? 'public, max-age=31536000' : 'no-cache' });
  createReadStream(f).pipe(res);
});
server.listen(port, host, () => console.log(`Игра: http://${host}:${port}`));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stopApi(); server.close(); process.exit(0); });

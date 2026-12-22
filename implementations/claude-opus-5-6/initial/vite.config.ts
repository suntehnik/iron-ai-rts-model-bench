import { defineConfig, type Plugin } from 'vite';

/** В режиме разработки API распознавания, синтеза и LLM работает на том же порту, что и страница. */
const api = (): Plugin => ({
  name: 'local-api',
  async configureServer(server) {
    const { handleApi } = await import(new URL('./server/api.mjs', import.meta.url).href) as { handleApi: (q: unknown, r: unknown) => Promise<boolean> };
    server.middlewares.use((req, res, next) => { void handleApi(req, res).then((done) => { if (!done) next(); }); });
  },
});
export default defineConfig({
  base: './', plugins: [api()], worker: { format: 'es' },
  server: { host: '127.0.0.1', port: 5173 },
  build: { target: 'es2022', assetsDir: 'js', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
});

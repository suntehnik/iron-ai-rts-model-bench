// Опциональный прокси на локальный ASR-сервер (tools/asr_server.py) для режима "server".
// cacheDir вынесен из node_modules: там может быть read-only симлинк на общий набор зависимостей.
export default {
  cacheDir: '.vite-cache',
  server: { proxy: { '/api/asr': { target: 'http://127.0.0.1:8765', rewrite: (p) => p.replace(/^\/api\/asr/, '/asr') } } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
};

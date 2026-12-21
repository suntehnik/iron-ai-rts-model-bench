import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: ['.', '/opt/web-game/js/node_modules'] },
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  preview: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: { main: resolve(__dirname, 'index.html'), demo: resolve(__dirname, 'render-demo.html') },
    },
  },
});

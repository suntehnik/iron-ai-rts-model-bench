import { defineConfig } from 'vite';
import { createSpeechMiddleware } from './server/speech-middleware.mjs';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  plugins: [
    {
      name: 'offline-speech-api',
      configureServer(server) {
        server.middlewares.use(createSpeechMiddleware());
      },
      configurePreviewServer(server) {
        server.middlewares.use(createSpeechMiddleware());
      },
    },
  ],
});

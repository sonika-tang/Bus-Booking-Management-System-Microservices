import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { msw } from 'msw/vite';

// The browser only ever talks to the API gateway (same origin, no CORS in the services).
// In development Vite proxies /api and /health to it; in Docker the gateway serves this app (#20).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const gateway = env.GATEWAY_URL || 'http://localhost:8080';
  const useMocks = env.VITE_API_MOCKS === 'true';
  const proxy = {
    '/api': { target: gateway, changeOrigin: true },
    '/health': { target: gateway, changeOrigin: true },
  };

  return {
    // `npm run dev:mock` serves the Mock Service Worker script; normal builds never include it.
    plugins: [react(), useMocks && msw({ mode: 'worker-only' })].filter(Boolean),
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.js'],
      css: false,
      restoreMocks: true,
      testTimeout: 15_000,
    },
  };
});

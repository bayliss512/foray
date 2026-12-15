import { defineConfig } from 'vite';

const api = 'http://localhost:5210';

export default defineConfig({
  build: { outDir: '../wwwroot', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  worker: { format: 'es' },
  server: { port: 5211, proxy: { '/api': api, '/map': api } },
});

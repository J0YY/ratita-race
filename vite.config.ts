import { defineConfig } from 'vite';

const SERVER = 'http://localhost:8787';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': SERVER,
      '/ws': { target: SERVER.replace('http', 'ws'), ws: true },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});

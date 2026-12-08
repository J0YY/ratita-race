import { defineConfig } from 'vite';

const SERVER = 'http://localhost:8787';

export default defineConfig({
  // GitHub Pages serves the site from /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH || '/',
  server: {
    port: 5173,
    proxy: {
      '/api': SERVER,
      '/ws': { target: SERVER.replace('http', 'ws'), ws: true },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});

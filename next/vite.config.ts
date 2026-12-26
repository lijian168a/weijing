import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  server: { host: '127.0.0.1', port: 5188, strictPort: true },
  preview: { host: '127.0.0.1', port: 5188, strictPort: true },
  build: { target: 'es2022', sourcemap: false, rollupOptions: { input: { main: resolve(__dirname, 'index.html'), map: resolve(__dirname, 'map-preview.html') } } },
});

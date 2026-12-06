import { defineConfig } from 'vite';

// 相对基址，保证 dist 可在任意静态目录下打开
export default defineConfig({
  base: './',
  server: { port: 5199, host: '127.0.0.1', strictPort: false },
  preview: { port: 5199, host: '127.0.0.1', strictPort: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});

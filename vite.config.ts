import { defineConfig } from 'vite';

// 饲料厂配料仓卸料 DEM 仿真 —— 纯 TypeScript + WebGPU，无运行时框架依赖
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});

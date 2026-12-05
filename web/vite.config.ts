import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 本機開發：前端跑在 Vite（5173），API 與 WebSocket 轉給 wrangler dev（8787）
export default defineConfig({
  plugins: [react()],
  server: {
    fs: { allow: ['..'] }, // 允許引用 ../packages/game-core
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});

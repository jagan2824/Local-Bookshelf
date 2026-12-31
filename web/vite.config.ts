import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8791',
      '/figures': 'http://127.0.0.1:8791',
      '/audio': 'http://127.0.0.1:8791',
      '/video': 'http://127.0.0.1:8791',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
  },
});

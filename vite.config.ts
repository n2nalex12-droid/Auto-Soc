import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: './',
  root: '.',
  build: {
    outDir: 'dist',
    target: 'es2020',
    rollupOptions: {
      input: resolve(__dirname, 'index.html')
    }
  },
  server: { port: 5173, host: true },
  // Long-running simulation: disable aggressive chunk splitting so hot loop stays in one module
  optimizeDeps: { include: [] }
});

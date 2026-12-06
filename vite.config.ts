import { defineConfig } from 'vite';

export default defineConfig({
  // relative base so the same build works for web, Android (Capacitor), and Electron (file://)
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    chunkSizeWarningLimit: 1500
  },
  server: {
    host: true,
    port: 3000,        // preview gateway forwards only port 3000
    strictPort: true,
    allowedHosts: true // gateway sends a different Host header
  }
});

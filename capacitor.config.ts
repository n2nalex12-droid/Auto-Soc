import type { CapacitorConfig } from '@capacitor/cli';

// Android shell: `npx cap init` wraps the Vite dist/ into a native
// Android WebView app.
const config: CapacitorConfig = {
  appId: 'app.autosociety.simulator',
  appName: 'Auto-Society',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https'
  }
};

export default config;

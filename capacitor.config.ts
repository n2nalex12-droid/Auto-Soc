import type { CapacitorConfig } from '@capacitor/cli';

// Android shell: `npm run android:init` wraps the Vite dist/ into a native
// Android WebView app. See platforms/android/README.md.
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

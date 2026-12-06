import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.autosoc.simulator',
  appName: 'Auto-soc',
  webDir: 'dist',
  android: { allowMixedContent: true },
  server: { androidScheme: 'https' }
};

export default config;

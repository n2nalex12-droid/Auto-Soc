import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android shell (Capacitor 6). One `npm run build` produces dist/, which
 * this config wraps into a native Android WebView app.
 *
 *   npm run android:add    # first time: create android/ project + sync
 *   npm run android:open   # open in Android Studio
 *   cd android && ./gradlew assembleDebug   # plain CLI build
 *
 * CI builds a debug APK on every push (.github/workflows/android-build.yml).
 */
const config: CapacitorConfig = {
  appId: 'app.autosociety.simulator',
  appName: 'Auto-Society',
  webDir: 'dist',
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false
  },
  server: {
    androidScheme: 'https'
  }
};

export default config;

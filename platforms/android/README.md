# Android build (Capacitor)

The web build is wrapped with Capacitor:

```bash
npm run build               # produces dist/
npx cap init auto-society com.autosociety.app --web-dir=dist
npx cap add android
npx cap sync
npx cap open android        # build APK/AAB in Android Studio
```

Requirements: Android Studio, JDK 17, Android SDK 34.

Notes:
- The simulation loop runs fine on mid-range phones (Canvas 2D + integer math).
- Touch pan is supported (single finger), pinch zoom maps to wheel events on
  modern WebViews; otherwise use the zoom keys.
- For local LLM mode, run Ollama on the same LAN and set its URL in settings
  (default port 11434).

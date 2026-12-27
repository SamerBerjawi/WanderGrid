# WanderGrid iOS & Capacitor Setup

WanderGrid already ships with a dependency-free runtime native bridge (`services/nativeBridge.ts`) and Capacitor config (`capacitor.config.ts`). The web build stays completely clean until you are ready to wrap the app for iOS / iPadOS.

## Prerequisites
- macOS with full **Xcode** installed (note: Command Line Tools alone are not enough)
- **CocoaPods** (`brew install cocoapods`) or Swift Package Manager support
- Apple Developer account for device signing, Push Notifications, Live Activities, and Wallet passes

## 1. Install Capacitor & Core Plugins
```bash
npm install @capacitor/core @capacitor/ios @capacitor/haptics @capacitor/status-bar @capacitor/app @capacitor/keyboard @capacitor/splash-screen
npm install -D @capacitor/cli
```

## 2. Build & Create the iOS Project
```bash
npm run build
npx cap add ios
npx cap sync ios
npx cap open ios
```

Whenever you update the web app:
```bash
npm run build && npx cap sync ios
```

## 3. What Activates Automatically via `services/nativeBridge.ts`
No application code changes are required after installing the Capacitor plugins:
- **Haptics (`@capacitor/haptics`)**: `haptic('selection' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error')` switches automatically from the Web Vibration API fallback to native Taptic Engine feedback across tabs, segmented controls, toggles, chips, swipe rows, edge-swipe back, and toast outcomes.
- **Status Bar (`@capacitor/status-bar`)**: `syncNativeStatusBar(isDark)` updates native light/dark status bar icons and background color in lockstep with the app theme.
- **Deep Links & Back (`@capacitor/app`)**: `registerNativeAppListeners(go)` handles `wandergrid://` custom URL schemes (e.g. `wandergrid://trip/123`, `wandergrid:///atlas?country=JP`) and universal links.

## 4. Deep Link & Universal Link Configuration
In Xcode → Target `App` → **Info** → **URL Types**, add URL scheme `wandergrid`.
For Universal Links, enable **Associated Domains** and add `applinks:your-domain.example` backed by `/.well-known/apple-app-site-association`.

## 5. Native Extension Points (Final Polish)
- **Live Activities & Dynamic Island**: Add a WidgetKit extension target (`ActivityKit`) fed from active trip/flight state via an App Group `UserDefaults` container or a small local Capacitor plugin.
- **Home & Lock Screen Widgets**: Reuse the same App Group snapshot to show upcoming trip countdowns, countries visited, and next flight legs.
- **Apple Wallet (`.pkpass`)**: Sign passes server-side with your Pass Type ID certificate and present them with `PKAddPassesViewController` from a custom plugin endpoint.

/**
 * Capacitor configuration for wrapping WanderGrid as a native iOS/iPadOS app.
 *
 * Intentionally written as a plain typed object (no `@capacitor/cli` import) so
 * the repository builds and type-checks cleanly with zero extra npm dependencies.
 */

export interface CapacitorConfigLike {
  appId: string;
  appName: string;
  webDir: string;
  bundledWebRuntime?: boolean;
  server?: {
    iosScheme?: string;
    androidScheme?: string;
  };
  ios?: {
    contentInset?: 'automatic' | 'scrollableAxes' | 'never' | 'always';
    allowsLinkPreview?: boolean;
    preferredContentMode?: 'recommended' | 'mobile' | 'desktop';
    backgroundColor?: string;
  };
  plugins?: {
    Keyboard?: {
      resize?: 'body' | 'ionic' | 'native' | 'none';
      resizeOnFullScreen?: boolean;
    };
    StatusBar?: {
      style?: 'DARK' | 'LIGHT' | 'DEFAULT';
      backgroundColor?: string;
      overlaysWebView?: boolean;
    };
    SplashScreen?: {
      launchAutoHide?: boolean;
      backgroundColor?: string;
      showSpinner?: boolean;
    };
  };
}

const config: CapacitorConfigLike = {
  appId: 'app.wandergrid.ios',
  appName: 'WanderGrid',
  webDir: 'dist',
  server: {
    iosScheme: 'https',
    androidScheme: 'https',
  },
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    backgroundColor: '#111412',
  },
  plugins: {
    Keyboard: {
      resize: 'native',
      resizeOnFullScreen: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#111412',
      overlaysWebView: true,
    },
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#111412',
      showSpinner: false,
    },
  },
};

export default config;

import path from 'path';
import { createRequire } from 'module';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

function viteDevApiPlugin(localMode: boolean) {
  return {
    name: 'vite-dev-api-plugin',
    configureServer(server: any) {
      // Flight lookup by number and date: the same module the backend serves, so local mode finds flights too (keyless sources only).
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (!req.url || !req.url.startsWith('/api/flights/lookup')) return next();
        try {
          const { resolveFlight } = createRequire(import.meta.url)('./backend_files/flightLookup.js');
          const q = new URL(req.url, 'http://localhost').searchParams;
          const result = await resolveFlight(String(q.get('flight') || ''), String(q.get('date') || ''));
          res.statusCode = result.ok ? 200 : 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result));
        } catch (err: any) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: 'lookup_failed', message: 'The flight lookup failed. Try again.', candidates: [], attempts: [] }));
        }
      });
      // Road and rail tracing: the same handlers the Express server uses (audit F-12), behind a minimal
      // Express-style req/res so there is one copy of the upstream chain to maintain.
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const url: string = req.url || '';
        const road = url.startsWith('/api/proxy/route?') || url.startsWith('/api/route?');
        const rail = url.startsWith('/api/proxy/rail?') || url.startsWith('/api/rail?');
        if (!road && !rail) return next();
        const { handleRouteProxy, handleRailRouteProxy } = createRequire(import.meta.url)('./backend_files/routeProxy.js');
        const query = Object.fromEntries(new URL(url, 'http://localhost').searchParams);
        const expressRes = {
          status(code: number) { res.statusCode = code; return expressRes; },
          set(name: string, value: string) { res.setHeader(name, value); return expressRes; },
          setHeader(name: string, value: string) { res.setHeader(name, value); return expressRes; },
          json(body: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); return expressRes; },
        };
        try {
          await (road ? handleRouteProxy : handleRailRouteProxy)({ query, headers: req.headers, method: req.method, url }, expressRes);
        } catch (err: any) {
          if (!res.writableEnded) expressRes.status(502).json({ ok: false, error: err?.message || 'Routing error' });
        }
      });
      // Local mode has no backend: answer the airport table (services/airportIndex.ts) with the backend's own
      // download-and-join (backend_files/airportData.js), kept in memory for the dev session.
      let airportIndexBody: Promise<string> | null = null;
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (!localMode || !req.url || !req.url.startsWith('/api/airports/index')) return next();
        const req2 = createRequire(import.meta.url);
        airportIndexBody ??= (async () => {
          const { downloadAirportRows, indexRowsFromTableRows } = req2('./backend_files/airportData.js');
          const { getAirportCoords } = req2('./backend_files/airportCoords.js');
          const { rows } = await downloadAirportRows();
          return JSON.stringify({ v: 1, rows: indexRowsFromTableRows(rows, getAirportCoords) });
        })();
        try {
          const body = await airportIndexBody;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(body);
        } catch (err: any) {
          airportIndexBody = null;
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Airport data unavailable' }));
        }
      });
      // The same for the carrier table (services/carrierIndex.ts, backend_files/carrierData.js).
      let carrierIndexBody: Promise<string> | null = null;
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (!localMode || !req.url || !req.url.startsWith('/api/carriers/index')) return next();
        carrierIndexBody ??= (async () => {
          const { downloadCarrierRows, indexRows, recordFromRow } = createRequire(import.meta.url)('./backend_files/carrierData.js');
          const { rows } = await downloadCarrierRows();
          return JSON.stringify({ v: 1, rows: indexRows(rows.map(recordFromRow)) });
        })();
        try {
          const body = await carrierIndexBody;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(body);
        } catch (err: any) {
          carrierIndexBody = null;
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Carrier data unavailable' }));
        }
      });
      // Integrations status check: the backend's own tester, so there is no second list of providers.
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (!req.url || !req.url.startsWith('/api/proxy/test/')) return next();
        const provider = req.url.replace('/api/proxy/test/', '').split('?')[0];
        res.setHeader('Content-Type', 'application/json');
        try {
          const { testProvider } = createRequire(import.meta.url)('./backend_files/integrationsTester.js');
          const result = await testProvider(provider);
          res.statusCode = result.success ? 200 : 502;
          res.end(JSON.stringify(result));
        } catch (err: any) {
          const unknown = /^Unknown provider/.test(err?.message || '');
          res.statusCode = unknown ? 400 : 502;
          res.end(JSON.stringify(unknown ? { error: err.message } : { provider, success: false, message: err?.message || 'Upstream timeout' }));
        }
      });
    }
  };
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      // `vite preview` (used by the e2e suite) sends the same Content-Security-Policy as the Express server
      // (backend_files/server.js CSP_DIRECTIVES), so policy breakages show up in tests. Keep them in sync.
      preview: {
        headers: {
          'Content-Security-Policy': [
            "default-src 'self'",
            "script-src 'self' 'wasm-unsafe-eval' blob:",
            "worker-src 'self' blob:",
            "child-src 'self' blob:",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https:",
            "font-src 'self' data:",
            "connect-src 'self' https: data: blob:",
            "media-src 'self' data: blob: https:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'self'",
          ].join('; '),
        },
      },
      server: {
        port: 3000,
        // Loopback only by default: the dev server and its unauthenticated proxy middleware must not be
        // reachable from the LAN unless you opt in with VITE_DEV_HOST=0.0.0.0 (SEC-018).
        host: env.VITE_DEV_HOST || 'localhost',
        proxy: {
          '/api': {
            target: env.VITE_API_TARGET || 'http://localhost:3001',
            changeOrigin: true
          }
        }
      },
      plugins: [
        react(),
        viteDevApiPlugin(env.VITE_LOCAL_MODE === 'true'),
        VitePWA({
          registerType: 'autoUpdate',
          includeAssets: [
            'apple-touch-icon.png', 
            'favicon.ico', 
            'favicon-32x32.png', 
            'favicon-16x16.png', 
            'app-icon-192.png', 
            'app-icon-512.png',
            'manifest.json'
          ],
          manifest: false, // Maintained in /public/manifest.json
          workbox: {
            // Precache only the app shell (PERF-006). Route chunks, map libraries and datasets are cached
            // at runtime the first time they are used (see the same-origin /assets/ rule below).
            globPatterns: [
              'index.html',
              'assets/index-*.{js,css}',
              'assets/runtime-helpers-*.js',
              'assets/vendor-motion-*.js',
              'favicon*.{png,ico}',
              'apple-touch-icon.png',
              'app-icon-192.png',
              'app-icon-512.png',
              'manifest.json',
            ],
            maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
            navigateFallback: '/index.html',
            // city-map.html is its own page (the 3D city map's frame), not the app shell.
            navigateFallbackDenylist: [/^\/api\//, /^\/city-map\.html/],
            skipWaiting: true,
            clientsClaim: true,
            cleanupOutdatedCaches: true,
            runtimeCaching: [
              {
                // Hashed, immutable build chunks: cached on first use so visited routes work offline.
                urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/'),
                handler: 'CacheFirst',
                options: {
                  cacheName: 'app-assets',
                  expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 60 },
                  cacheableResponse: { statuses: [200] },
                },
              },
              {
                urlPattern: /^https:\/\/.*\.tile\.openstreetmap\.org\//,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'osm-tiles',
                  expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 30 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/images\.unsplash\.com\//,
                handler: 'StaleWhileRevalidate',
                options: {
                  cacheName: 'unsplash-images',
                  expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 30 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/flagcdn\.com\//,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'flag-icons',
                  expiration: { maxEntries: 250, maxAgeSeconds: 60 * 60 * 24 * 60 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/tiles\.openfreemap\.org\//,
                handler: 'StaleWhileRevalidate',
                options: {
                  cacheName: 'openfreemap-tiles',
                  // Room for the tiles of several saved offline trips (utils/offlinePack.ts keeps up to 300 each).
                  expiration: { maxEntries: 2500, maxAgeSeconds: 60 * 60 * 24 * 60 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\//,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'aws-terrarium-dem-tiles',
                  expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /^https:\/\/gibs-[a-c]\.earthdata\.nasa\.gov\/wmts\//,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'nasa-gibs-tiles',
                  expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 3 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
              {
                urlPattern: /\/data\/.*\.geojson$/,
                handler: 'StaleWhileRevalidate',
                options: {
                  cacheName: 'local-geojson-data',
                  expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 30 },
                  cacheableResponse: {
                    statuses: [0, 200],
                  },
                },
              },
            ],
          },
        }),
      ],
      // No API keys are inlined into the bundle (SEC-010): keys are read by the server only.
      resolve: {
        alias: {
          '@': path.resolve('.'),
          'react': path.resolve('./node_modules/react'),
          'react-dom': path.resolve('./node_modules/react-dom'),
          'react/jsx-runtime': path.resolve('./node_modules/react/jsx-runtime'),
          'react/jsx-dev-runtime': path.resolve('./node_modules/react/jsx-dev-runtime'),
          'react-dom/client': path.resolve('./node_modules/react-dom/client'),
          'react-dom/server': path.resolve('./node_modules/react-dom/server'),
        },
        dedupe: ['react', 'react-dom'],
        preserveSymlinks: false
      },
      optimizeDeps: {
        include: ['searoute-js', 'react', 'react-dom', 'motion', 'motion/react', '@deck.gl/react', '@deck.gl/layers', '@deck.gl/core', '@deck.gl/geo-layers', '@deck.gl/mapbox'],
        exclude: ['maplibre-gl'],
        esbuildOptions: {
          plugins: [{
            // geojson-path-finder does require('tinyqueue'). esbuild takes tinyqueue's ESM entry and hands back a
            // namespace object, so "Queue is not a constructor" broke every sea lane in dev. Use its CommonJS build.
            name: 'tinyqueue-cjs',
            setup(build: any) {
              build.onResolve({ filter: /^tinyqueue$/ }, (args: any) => (
                /geojson-path-finder/.test(args.importer)
                  ? { path: createRequire(args.importer).resolve('tinyqueue') }
                  : undefined
              ));
            }
          }]
        }
      },
      build: {
        target: 'es2022',
        cssMinify: true,
        chunkSizeWarningLimit: 1200,
        rollupOptions: {
          // city-map.html is the 3D city map's frame (Hike, Bike, Run): Mapbox GL JS runs there, away from MapLibre.
          input: {
            index: path.resolve(__dirname, 'index.html'),
            cityMap: path.resolve(__dirname, 'city-map.html'),
          },
          output: {
            // The Hugeicons set behind the icon finder is one lazy chunk, named so the app-shell precache glob
            // (`assets/index-*`) does not pick it up; it is cached at runtime on first use.
            chunkFileNames: chunkInfo => (
              chunkInfo.facadeModuleId?.includes('@hugeicons/core-free-icons')
                ? 'assets/hugeicons-all-[hash].js'
                : 'assets/[name]-[hash].js'
            ),
            manualChunks(id) {
              // Vite's dynamic-import preload helper is used by every lazy view; left to Rollup it landed in
              // vendor-deckgl, making the login page download the whole map stack (PERF-001).
              if (id.includes('vite/preload-helper') || id.includes('commonjsHelpers')) {
                return 'runtime-helpers';
              }
              if (id.includes('node_modules')) {
                if (id.includes('@deck.gl') || id.includes('@luma.gl') || id.includes('@loaders.gl') || id.includes('maplibre-gl')) {
                  return 'vendor-deckgl';
                }
                if (id.includes('motion') || id.includes('framer-motion')) {
                  return 'vendor-motion';
                }
              }
            }
          }
        }
      }
    };
});
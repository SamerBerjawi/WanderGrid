import { defineConfig } from '@playwright/test';

const REPO = '../..';
const API_PORT = process.env.E2E_API_PORT || '3001';
const CONTROL_PORT = process.env.E2E_CONTROL_PORT || '3099';
const PREVIEW_PORT = process.env.E2E_PREVIEW_PORT || '4173';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // All tests share one in-memory database that each test resets, so run serially.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: `http://localhost:${PREVIEW_PORT}`,
    channel: 'chrome', // use the locally installed Google Chrome; no browser download needed
    launchOptions: {
      args: ['--enable-unsafe-swiftshader'],
    },
    serviceWorkers: 'block', // the PWA service worker would otherwise cache between tests
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  ],
  webServer: [
    {
      command: 'node support/backend-harness.cjs',
      url: `http://localhost:${CONTROL_PORT}/health`,
      env: { E2E_API_PORT: API_PORT, E2E_CONTROL_PORT: CONTROL_PORT, E2E_RATE_LIMIT_MAX: '100000', E2E_BLOCK_EXTERNAL: '1' },
      timeout: 60_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // Production build (no localStorage fallback), served by vite preview which proxies /api -> API_PORT.
      command: `npx vite build --outDir tests/e2e/.dist --emptyOutDir --logLevel error && npx vite preview --outDir tests/e2e/.dist --port ${PREVIEW_PORT} --strictPort`,
      cwd: REPO,
      // The production build needs more than Node's default heap (same as the Dockerfile build).
      env: { VITE_API_TARGET: `http://localhost:${API_PORT}`, NODE_OPTIONS: '--max-old-space-size=4096' },
      url: `http://localhost:${PREVIEW_PORT}`,
      timeout: 240_000,
      reuseExistingServer: false,
    },
  ],
});

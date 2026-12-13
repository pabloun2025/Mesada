import { defineConfig, devices } from '@playwright/test';

/** E2E_BROWSERS=all añade Firefox y WebKit (Safari) para la prueba corta de navegadores; se usa en GitHub Actions. */
const extra = process.env.E2E_BROWSERS === 'all';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    ...(extra
      ? [
          { name: 'firefox', use: { ...devices['Desktop Firefox'], locale: 'es-ES', timezoneId: 'Europe/Madrid' }, testMatch: /navegadores\.spec/ },
          { name: 'webkit', use: { ...devices['Desktop Safari'], locale: 'es-ES', timezoneId: 'Europe/Madrid' }, testMatch: /navegadores\.spec/ },
        ]
      : []),
  ],
  webServer: {
    command: './start-server.sh',
    url: 'http://localhost:3100/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

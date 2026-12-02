// E2E against the real server + Vite dev server. Uses the installed Google Chrome (no browser download).
import { defineConfig } from '@playwright/test';

const API_PORT = 8797;
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  timeout: 60_000, // the first page load compiles Vite on demand and the full-flow test takes screenshots
  use: { baseURL: 'http://127.0.0.1:5173', channel: 'chrome', screenshot: 'off' },
  webServer: [
    { command: 'node server/server.mjs', url: `http://127.0.0.1:${API_PORT}/m/au-tax/tax-years`, env: { AUTAX_PORT: String(API_PORT) }, reuseExistingServer: false },
    { command: 'npx vite --config web/vite.config.ts', url: 'http://127.0.0.1:5173/m/au-tax/', env: { AUTAX_PORT: String(API_PORT) }, reuseExistingServer: false },
    // Built app served by the Node server with a shared password (used by tests/e2e/login.spec.mjs).
    { command: 'npm run build:web && node server/server.mjs', url: 'http://127.0.0.1:8798/health', env: { PORT: '8798', HOST: '127.0.0.1', APP_USER: 'e2e_only_user', APP_PASSWORD: 'e2e-only-shared-password-1', SESSION_SECRET: 'e2e-only-session-secret-0123456789abcdef' }, reuseExistingServer: false, timeout: 120000 },
  ],
});

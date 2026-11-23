// E2E against the real server + Vite dev server. Uses the installed Google Chrome (no browser download).
import { defineConfig } from '@playwright/test';

const API_PORT = 8797;
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  use: { baseURL: 'http://127.0.0.1:5173', channel: 'chrome', screenshot: 'off' },
  webServer: [
    { command: 'node server/server.mjs', url: `http://127.0.0.1:${API_PORT}/m/au-tax/tax-years`, env: { AUTAX_PORT: String(API_PORT) }, reuseExistingServer: false },
    { command: 'npx vite --config web/vite.config.ts', url: 'http://127.0.0.1:5173/m/au-tax/', env: { AUTAX_PORT: String(API_PORT) }, reuseExistingServer: false },
  ],
});

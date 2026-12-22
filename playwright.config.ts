import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4311'
export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 18000,
  use: { baseURL, channel: 'chrome', viewport: { width: 1320, height: 860 }, screenshot: 'only-on-failure' },
  webServer: {
    command: 'node --import tsx tests/browser-server.ts',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
  },
})

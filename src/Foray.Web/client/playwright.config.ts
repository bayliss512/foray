import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Runs against the built app: npm run build, then npm run e2e.
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  // CI machines draw the map without a graphics card, which can hold the page up for seconds.
  expect: { timeout: 20_000 },
  workers: 2,
  use: { baseURL: 'http://localhost:5212', colorScheme: 'light', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1360, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `dotnet run -c Release --project .. --no-launch-profile --urls http://localhost:5212 -- --LoopsPerMinute=1000 --LoopSeconds=60 --SignInsPerMinute=1000 --TileFixtures=../../tests/fixtures/tiles --StatePath="${mkdtempSync(join(tmpdir(), 'foray-e2e-'))}"`,
    url: 'http://localhost:5212/healthz', timeout: 90_000, reuseExistingServer: false,
  },
});

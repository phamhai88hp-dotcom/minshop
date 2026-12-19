import { defineConfig, devices } from '@playwright/test';

// The daily web check (.github/workflows/daily-web-check.yml): read-only, on the
// live shop, from phone-sized browsers. It creates nothing, so there is no
// teardown. QA_BASE_URL, QA_ADMIN_USER and QA_ADMIN_PASSWORD come from the
// environment.
const baseURL = process.env.QA_BASE_URL;
if (!baseURL) throw new Error('QA_BASE_URL is required, e.g. https://minshop.eng4kid.workers.dev');

export default defineConfig({
  testDir: './daily',
  workers: 1,
  fullyParallel: false,
  // One retry absorbs a network blip; a real problem fails twice.
  retries: process.env.CI ? 1 : 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    // Screenshots are taken by the tests themselves, and only of public pages
    // (never Admin screens: this repository and its artifacts are public).
    screenshot: 'off',
    trace: 'off',
    video: 'off',
  },
  projects: [
    { name: 'iPhone', use: { ...devices['iPhone 13'] } },
    { name: 'Android', use: { ...devices['Pixel 7'] } },
  ],
});

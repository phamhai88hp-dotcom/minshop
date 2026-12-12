import { defineConfig, devices } from '@playwright/test';

// Runs against the live Worker (or a not-yet-live preview version of it).
// QA_BASE_URL, QA_ADMIN_USER and QA_ADMIN_PASSWORD come from the environment;
// nothing secret lives in this folder.
const baseURL = process.env.QA_BASE_URL;
if (!baseURL) throw new Error('QA_BASE_URL is required, e.g. https://minshop.eng4kid.workers.dev');

export default defineConfig({
  testDir: './tests',
  // One run at a time: both phones share the same live shop and the cleanup.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  // No HTML report: its step list would carry the typed password, and this repo is public.
  reporter: process.env.CI ? [['list'], ['./summary-reporter.ts']] : [['list']],
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    screenshot: 'only-on-failure',
    // Traces carry cookies; keep them off. Screenshots and video are enough.
    trace: 'off',
    // No video: recordings would keep every Admin screen. The check account has
    // no Orders permission, so screenshots never show customers.
    video: 'off',
  },
  projects: [
    { name: 'iPhone', use: { ...devices['iPhone 13'] } },
    { name: 'Android', use: { ...devices['Pixel 7'] } },
  ],
});

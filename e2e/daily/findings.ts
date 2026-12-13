import { appendFileSync, mkdirSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';

// Every problem the daily check finds is appended here, one JSON per line, so
// the workflow can list all of them in one report (and a test keeps going after
// the first problem instead of stopping there).
export const OUT = new URL('../daily-out/', import.meta.url).pathname;
mkdirSync(OUT + 'shots', { recursive: true });

export interface Finding {
  area: string;
  level: 'problem' | 'notice';
  message: string;
  phone?: string;
  url?: string;
  shot?: string;
  /** Which test and attempt found it: the report keeps only each test's last attempt (retries). */
  test?: string;
  retry?: number;
}

export const origin = (info: TestInfo) => ({ phone: info.project.name, test: info.testId, retry: info.retry });

export function record(f: Finding) {
  appendFileSync(OUT + 'findings.jsonl', JSON.stringify(f) + '\n');
}

// Only public storefront pages are ever photographed.
const PRIVATE = /^\/(admin|api|account|order|pay|checkout)(\/|$)/;

export async function shoot(page: Page, info: TestInfo, name: string): Promise<string | undefined> {
  const path = new URL(page.url()).pathname;
  if (PRIVATE.test(path)) return undefined;
  const file = `${info.project.name}-${name}`.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 80) + '.png';
  await page.screenshot({ path: OUT + 'shots/' + file, fullPage: false }).catch(() => undefined);
  return file;
}

/** Problems found on one page; fails the test at the end if there are any. */
export class PageProblems {
  private list: string[] = [];
  constructor(private info: TestInfo) {}
  add(message: string) {
    this.list.push(message);
  }
  get count() {
    return this.list.length;
  }
  async flush(page: Page, area: string, name: string) {
    if (!this.list.length) return;
    const shot = await shoot(page, this.info, name);
    for (const message of this.list) record({ area, level: 'problem', message, ...origin(this.info), url: new URL(page.url()).pathname, shot });
    this.all.push(...this.list.map((m) => `${new URL(page.url()).pathname}: ${m}`));
    this.list = [];
  }
  all: string[] = [];
}

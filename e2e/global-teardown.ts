import type { FullConfig } from '@playwright/test';
import { adminApi, cleanup, qaItems } from './lib';

// Always runs, pass or fail: remove the hidden QA products and their files.
// Cleanup problems are warnings, not failures: the test data is hidden from
// customers and the next run carries on where this one stopped.
export default async function globalTeardown(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  let api;
  try {
    api = await adminApi(baseURL);
  } catch (err) {
    console.log('::warning::QA cleanup: ' + (err as Error).message);
    return;
  }
  const report = await cleanup(api);
  console.log('QA cleanup: ' + JSON.stringify(report));
  const left = await qaItems(api).catch(() => []);
  if (left.length) console.log('::warning::Còn ' + left.length + ' sản phẩm kiểm tra (ẩn) chưa dọn, lần chạy sau dọn tiếp.');
  if (report.more) console.log('::warning::QA cleanup: còn ' + report.driveRemaining + ' tệp/thư mục QA trên Drive, lần chạy sau dọn tiếp.');
  for (const w of report.warnings) console.log('::warning::QA cleanup: ' + w);
  await api.dispose();
}

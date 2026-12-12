import type { FullConfig } from '@playwright/test';
import { adminApi, cleanup, qaItems } from './lib';

// Always runs, pass or fail: remove every hidden QA product and its files.
export default async function globalTeardown(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  const api = await adminApi(baseURL);
  const report = await cleanup(api);
  const left = await qaItems(api);
  console.log('QA cleanup: ' + JSON.stringify(report));
  if (left.length) throw new Error('Còn ' + left.length + ' sản phẩm kiểm tra chưa dọn được.');
  if (report.supabase === 'purge-function-missing') {
    console.log('::warning::Supabase chưa có hàm nt_qa_purge: các dòng ảnh thử vẫn nằm trong Supabase (không hiện cho khách). Cài supabase/qa/nt_qa_purge.sql một lần.');
  }
  for (const w of report.warnings) console.log('::warning::QA cleanup: ' + w);
  await api.dispose();
}

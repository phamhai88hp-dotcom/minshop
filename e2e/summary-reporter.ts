import { appendFileSync } from 'node:fs';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

// Writes a short Vietnamese table to the GitHub job page: which flow, which
// phone, passed / failed / skipped and why. No cookies, no secrets.
const icon: Record<string, string> = { passed: '✅ Đạt', failed: '❌ Lỗi', timedOut: '❌ Quá giờ', skipped: '⚪ Bỏ qua', interrupted: '❌ Dừng' };

export default class SummaryReporter implements Reporter {
  private rows = new Map<string, string>();
  onTestEnd(test: TestCase, result: TestResult) {
    const phone = test.parent.project()?.name ?? '';
    const note = result.status === 'skipped'
      ? test.annotations.filter((a) => a.type === 'skip').map((a) => a.description).join('; ')
      : result.error?.message?.split('\n')[0] ?? test.annotations.map((a) => a.type + ': ' + a.description).join('; ');
    const clean = (note ?? '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\|/g, '/').slice(0, 300);
    // Last attempt wins (retries).
    this.rows.set(phone + test.title, `| ${test.title} | ${phone} | ${icon[result.status] ?? result.status} | ${clean} |`);
  }
  onEnd(result: FullResult) {
    const file = process.env.GITHUB_STEP_SUMMARY;
    if (!file) return;
    const head = result.status === 'passed' ? '### ✅ Kiểm tra Admin trên web thật: đạt' : '### ❌ Kiểm tra Admin trên web thật: CÓ LỖI';
    appendFileSync(file, [head, '', '| Luồng | Máy | Kết quả | Ghi chú |', '|---|---|---|---|', ...this.rows.values(), ''].join('\n') + '\n');
  }
}

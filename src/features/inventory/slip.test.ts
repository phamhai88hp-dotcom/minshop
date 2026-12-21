import { describe, expect, it } from 'vitest';
import { describeSlip, slipOperation } from './slip';

describe('phiếu kho Xuất / Nhập', () => {
  it('Xuất bán theo kênh giữ kênh, trừ hàng', () => {
    expect(slipOperation('out', 'tiktok', '')).toEqual({ op: 'issue', channel: 'tiktok', source: '' });
    expect(slipOperation('out', 'offline', 'x')).toEqual({ op: 'issue', channel: 'offline', source: '' });
  });
  it('Xuất hư hỏng / nội bộ không có kênh', () => {
    expect(slipOperation('out', 'damage', '')?.op).toBe('damage');
    expect(slipOperation('out', 'internal', '')).toEqual({ op: 'issue', channel: '', source: '' });
  });
  it('Xuất phải chọn xuất cho đâu', () => {
    expect(slipOperation('out', '', '')).toBeNull();
    expect(slipOperation('out', 'web', '')).toBeNull();
  });
  it('Nhập: nguồn không bắt buộc, khách trả là hoàn nhập', () => {
    expect(slipOperation('in', '', '')).toEqual({ op: 'receive', channel: '', source: '' });
    expect(slipOperation('in', 'facebook', ' Xưởng A ')).toEqual({ op: 'receive', channel: '', source: 'Xưởng A' });
    expect(slipOperation('in', '', 'khách trả hàng')?.op).toBe('return');
  });
  it('lịch sử cũ vẫn đọc ra Xuất / Nhập', () => {
    expect(describeSlip({ operation: 'issue', channel: 'facebook' })).toEqual({ kind: 'Xuất', detail: 'Bán Facebook' });
    expect(describeSlip({ operation: 'external', channel: 'zalo' }).kind).toBe('Xuất');
    expect(describeSlip({ operation: 'cancel', channel: 'zalo' }).kind).toBe('Nhập');
    expect(describeSlip({ operation: 'receive', channel: '', source: 'Xưởng A' })).toEqual({ kind: 'Nhập', detail: 'Xưởng A' });
  });
});

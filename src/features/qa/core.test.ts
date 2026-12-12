import { describe, expect, it } from 'vitest';
import { isQaProduct, isQaSku } from './core';

describe('QA product guard', () => {
  it('accepts only fully marked, hidden check products', () => {
    expect(isQaProduct({ sku: 'QA-E2E-12345', name: '[QA tự động] Bình thử', active: 0 })).toBe(true);
  });
  it('refuses a product that is for sale, even with QA marks', () => {
    expect(isQaProduct({ sku: 'QA-E2E-12345', name: '[QA tự động] Bình thử', active: 1 })).toBe(false);
  });
  it('refuses a real SKU or a real name', () => {
    expect(isQaProduct({ sku: 'MD-20285', name: '[QA tự động] x', active: 0 })).toBe(false);
    expect(isQaProduct({ sku: 'QA-E2E-1', name: 'Bình lồng đèn trái tim', active: 0 })).toBe(false);
    expect(isQaProduct({ sku: 'XQA-E2E-1', name: '[QA tự động] x', active: 0 })).toBe(false);
  });
  it('checks SKU shape', () => {
    expect(isQaSku('qa-e2e-77')).toBe(true);
    expect(isQaSku('QA-E2E-1;drop')).toBe(false);
    expect(isQaSku(null)).toBe(false);
  });
});

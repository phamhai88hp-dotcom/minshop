/**
 * End-to-end check data (the "kiểm tra sau deploy" run on the live site).
 *
 * Every product the check creates is marked three ways, and cleanup only ever
 * touches a product that carries all three, so a real product can never match:
 *   - SKU starts with QA_SKU_PREFIX
 *   - name starts with QA_NAME_PREFIX
 *   - it is not for sale (active = 0), so customers never see it
 */
export const QA_SKU_PREFIX = 'QA-E2E-';
export const QA_NAME_PREFIX = '[QA tự động]';

export function isQaSku(sku: unknown): boolean {
  return typeof sku === 'string' && sku.toUpperCase().startsWith(QA_SKU_PREFIX) && /^[A-Za-z0-9_-]{2,32}$/.test(sku);
}

export function isQaProduct(row: { sku?: unknown; name?: unknown; active?: unknown }): boolean {
  return (
    isQaSku(row.sku) &&
    typeof row.name === 'string' &&
    row.name.startsWith(QA_NAME_PREFIX) &&
    Number(row.active) === 0
  );
}

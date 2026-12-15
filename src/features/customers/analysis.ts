// "Phân tích khách hàng": numbers computed in D1 for the Admin page, plus an
// optional AI read of them. The AI (free Gemini first, then the other free
// providers) gets only the anonymised payload from analysis-core: customer
// codes, provinces and totals, never names, phones, emails or addresses.
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { toMajorUnits } from '../../money';
import { loadMediaConfig } from '../integrations/nt-media';
import { AiUnavailable, generateJson, type AiKeys } from '../integrations/nt-ai-provider';
import { sampleLines } from './analysis-sample';
import {
  INSIGHT_SCHEMA, INSIGHT_SYSTEM, aiPayload, analyse, customerKey, findPii, parseInsight,
  type Analysis, type AnalysisLine, type Insight,
} from './analysis-core';

export class AnalysisError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Order lines of the last `months` months (Vietnam time), amounts in đồng. */
export async function loadLines(months = 12): Promise<AnalysisLine[]> {
  const currency = getConfig().currency;
  const { results } = await env.DB.prepare(
    `SELECT o.id AS order_id, strftime('%Y-%m-%d %H:%M', o.created_at, '+7 hours') AS created_vn, o.status,
            COALESCE(json_extract(o.ship_address, '$.channel'), 'web') AS channel,
            o.amount_total_cents - o.refunded_cents AS total_minor, o.amount_total_cents AS gross_minor, o.shipping_cents AS shipping_minor,
            o.email, o.ship_address, s.sku, oi.name AS item, oi.quantity AS qty, oi.price_cents AS price_minor
       FROM orders o JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN product_variants v ON v.id = oi.variant_id
       LEFT JOIN nt_skus s ON s.item_id = COALESCE(v.public_id, p.public_id)
      WHERE o.created_at >= datetime('now', ?) AND (o.payment_method IS NULL OR o.payment_method <> 'demo')
      ORDER BY o.id, oi.id LIMIT 20000`,
  ).bind(`-${Math.max(1, Math.min(36, months))} months`).all<Omit<AnalysisLine, 'total' | 'gross' | 'shipping' | 'price'> & { total_minor: number; gross_minor: number; shipping_minor: number; price_minor: number }>();
  const m = (v: number) => Math.round(toMajorUnits(v ?? 0, currency));
  return (results ?? []).map(({ total_minor, gross_minor, shipping_minor, price_minor, ...r }) => ({ ...r, total: m(total_minor), gross: m(gross_minor), shipping: m(shipping_minor), price: m(price_minor) }));
}

/** KH-0001 style codes, created on first sight and stable afterwards. */
export async function customerCodes(keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(keys)].slice(0, 500);
  if (!uniq.length) return out;
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    await env.DB.batch(chunk.map((k) => env.DB.prepare('INSERT OR IGNORE INTO nt_customer_codes(key) VALUES(?)').bind(k)));
    const { results } = await env.DB.prepare(`SELECT seq, key FROM nt_customer_codes WHERE key IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<{ seq: number; key: string }>();
    for (const r of results ?? []) out.set(r.key, 'KH-' + String(r.seq).padStart(4, '0'));
  }
  return out;
}

export interface CustomerView { code: string; name: string; phone: string; email: string }

/** For the Admin page only: code → who it is (Admin sees everything). */
export function contactFor(key: string, lines: AnalysisLine[]): Omit<CustomerView, 'code'> {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (customerKey(l.email, l.ship_address) !== key) continue;
    let a: Record<string, unknown> = {};
    try { a = l.ship_address ? JSON.parse(l.ship_address) : {}; } catch { /* legacy */ }
    return { name: String(a.name ?? ''), phone: String(a.phone ?? ''), email: l.email ?? '' };
  }
  return { name: '', phone: '', email: '' };
}

/** Months back from today (Vietnam date) as 'YYYY-MM-DD HH:MM' lower bound. */
function since(months: number, now = Date.now()): string {
  const d = new Date(now + 7 * 3_600_000);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10) + ' 00:00';
}

/**
 * Real orders, or (sample = true) made-up ones built in memory: the sample
 * writes nothing to D1, not even customer codes (they are numbered on the fly).
 */
export async function buildAnalysis(months = 12, sample = false): Promise<{ analysis: Analysis; lines: AnalysisLine[]; codes: Map<string, string> }> {
  if (sample) {
    const from = since(months);
    const lines = sampleLines().filter((l) => l.created_vn >= from);
    const analysis = analyse(lines);
    const codes = new Map(analysis.topCustomers.map((c, i) => [c.key, 'KH-M' + String(i + 1).padStart(3, '0')]));
    return { analysis, lines, codes };
  }
  const lines = await loadLines(months);
  const analysis = analyse(lines);
  const codes = await customerCodes(analysis.topCustomers.map((c) => c.key));
  return { analysis, lines, codes };
}

/** The exact JSON the AI would receive (also shown on the page so the owner can see it). */
export async function anonymisedPayload(months = 12, sample = false) {
  const { analysis, lines, codes } = await buildAnalysis(months, sample);
  const payload = aiPayload(analysis, (k) => codes.get(k) ?? 'KH-????');
  const leak = findPii(payload, lines);
  if (leak) throw new AnalysisError(500, 'Dừng lại: dữ liệu gửi AI còn thông tin khách (' + leak + '). Không gửi.');
  return { payload, analysis };
}

export async function aiInsight(months = 12, sample = false): Promise<{ provider: string; insight: Insight; payload: unknown }> {
  const { payload, analysis } = await anonymisedPayload(months, sample);
  if (analysis.orders === 0) throw new AnalysisError(400, 'Chưa có đơn nào trong khoảng thời gian này để phân tích.');
  const { config } = await loadMediaConfig().catch(() => ({ config: {} as AiKeys }));
  try {
    const out = await generateJson({
      system: INSIGHT_SYSTEM,
      prompt: (sample ? 'Đây là DỮ LIỆU MẪU để thử tính năng, không phải số thật của cửa hàng.\n' : '') + 'Số liệu bán hàng (đã ẩn danh khách hàng):\n' + JSON.stringify(payload),
      schema: INSIGHT_SCHEMA as unknown as Record<string, unknown>,
      accept: (d) => parseInsight(d) !== null,
    }, { geminiKey: config.geminiKey, geminiKey2: config.geminiKey2, geminiModel: config.geminiModel, groqKey: config.groqKey });
    return { provider: out.provider, insight: parseInsight(out.data)!, payload };
  } catch (err) {
    if (err instanceof AiUnavailable && err.code === 'ai_not_configured') throw new AnalysisError(503, 'Chưa có khoá AI (Gemini) trong Thiết lập kết nối. Số liệu bên dưới vẫn đúng.');
    if (err instanceof AiUnavailable) throw new AnalysisError(503, 'AI tạm hết lượt miễn phí (đã thử mọi AI dự phòng). Số liệu bên dưới vẫn đúng; thử lại sau ít phút.');
    throw err;
  }
}

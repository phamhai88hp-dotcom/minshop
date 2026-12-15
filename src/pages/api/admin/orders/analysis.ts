import type { APIRoute } from 'astro';
import { AnalysisError, aiInsight } from '../../../../features/customers/analysis';
export const prerender = false;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
});

// "AI nhận xét" on Khách hàng → Phân tích. Sends only the anonymised payload.
export const POST: APIRoute = async ({ request, url }) => {
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Yêu cầu khác nguồn bị từ chối.' }, 403);
  const m = (await request.json().catch(() => ({}))) as { months?: unknown; sample?: unknown };
  const months = [3, 6, 12, 24].includes(Number(m.months)) ? Number(m.months) : 12;
  try {
    return json(await aiInsight(months, m.sample === true));
  } catch (err) {
    if (err instanceof AnalysisError) return json({ error: err.message }, err.status);
    console.error(JSON.stringify({ event: 'nt_customer_analysis_failed', message: err instanceof Error ? err.message.slice(0, 120) : 'error' }));
    return json({ error: 'Không thể phân tích lúc này. Thử lại.' }, 500);
  }
};

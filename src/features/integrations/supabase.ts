/** Optional server-only Supabase health probe. No calls from storefront or checkout. */
export type SupabaseStatus = 'unconfigured' | 'ready' | 'unavailable';
export async function probeSupabase(projectRef?: string, secretKey?: string, request: typeof fetch = fetch): Promise<SupabaseStatus> {
  if (!projectRef || !secretKey) return 'unconfigured';
  if (!/^[a-z0-9]{20}$/.test(projectRef) || !secretKey.startsWith('sb_secret_')) return 'unavailable';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await request('https://' + projectRef + '.supabase.co/rest/v1/rpc/nt_ai_health', {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { apikey: secretKey, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) return 'unavailable';
    const body = await response.json() as {schema_version?:number;status?:string};
    return body?.schema_version===1 && body.status==='ready' ? 'ready' : 'unavailable';
  } catch { return 'unavailable'; }
  finally { clearTimeout(timer); }
}

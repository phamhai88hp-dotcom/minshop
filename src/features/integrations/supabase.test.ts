import { describe, expect, it, vi } from 'vitest';
import { probeSupabase } from './supabase';
describe('optional Supabase probe',()=>{
 const ref='abcdefghijklmnopqrst', key='sb_secret_test_fixture';
 it('does not call an unconfigured or malformed endpoint',async()=>{
  const f=vi.fn();
  expect(await probeSupabase(undefined,key,f)).toBe('unconfigured');
  expect(await probeSupabase('evil.example',key,f)).toBe('unavailable');
  expect(f).not.toHaveBeenCalled();
 });
 it('uses HTTPS and server apikey, never Authorization bearer',async()=>{
  const f=vi.fn(async()=>new Response(JSON.stringify({schema_version:1,status:'ready'})));
  expect(await probeSupabase(ref,key,f)).toBe('ready');
  expect(f).toHaveBeenCalledWith('https://'+ref+'.supabase.co/rest/v1/rpc/nt_ai_health',expect.objectContaining({method:'POST',redirect:'error',headers:{apikey:key,'Content-Type':'application/json'}}));
 });
 it('fails closed for HTTP errors, network errors and schema mismatch',async()=>{
  for(const f of [vi.fn(async()=>new Response('',{status:403})),vi.fn(async()=>{throw new Error('network');}),vi.fn(async()=>new Response(JSON.stringify({schema_version:2,status:'ready'})))]) expect(await probeSupabase(ref,key,f)).toBe('unavailable');
 });
});

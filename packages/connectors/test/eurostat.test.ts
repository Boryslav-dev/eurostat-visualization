import { describe, expect, it } from 'vitest';
import { eurostatUrl, fetchEurostat } from '../src/index.ts';

describe('fetchEurostat', () => {
  it('builds a URL with repeated params and JSON/en defaults', () => {
    const u = new URL(eurostatUrl('sbs_ovw_act', { geo: ['ES', 'PT'], time: '2024' }));
    expect(u.pathname).toMatch(/\/data\/sbs_ovw_act$/);
    expect(u.searchParams.getAll('geo')).toEqual(['ES', 'PT']);
    expect(u.searchParams.get('format')).toBe('JSON');
    expect(u.searchParams.get('lang')).toBe('en');
  });
  it('retries on 429 honouring Retry-After', async () => {
    let calls = 0;
    const fake = (async () => {
      calls++;
      if (calls === 1) return new Response('busy', { status: 429, headers: { 'Retry-After': '0' } });
      return new Response(JSON.stringify({ id: [], size: [], value: {} }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await fetchEurostat('x', {}, { fetchImpl: fake, retries: 2, baseDelayMs: 1 });
    expect(calls).toBe(2);
    expect(r.doc).toEqual({ id: [], size: [], value: {} });
  });
  it('gives up after retries with the HTTP status in the error', async () => {
    const fake = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    await expect(fetchEurostat('x', {}, { fetchImpl: fake, retries: 1, baseDelayMs: 1 })).rejects.toThrow(/500/);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseScopeParams, scopeToParams } from '../src/state/scope.ts';
import { parseScreenParams } from '../src/state/useScreenParams.ts';

afterEach(() => vi.restoreAllMocks());

describe('scope from URL', () => {
  it('parses geo, nace, period and compare list', () => {
    expect(parseScopeParams(new URLSearchParams('geo=BE&nace=C19&period=2024&compare=ES,PT'))).toEqual({ geo: 'BE', nace: 'C19', period: '2024', compare: ['ES', 'PT'] });
  });
  it('defaults when absent', () => {
    expect(parseScopeParams(new URLSearchParams(''))).toEqual({ geo: 'ES', nace: 'B-S_X_O_S94', period: '2024', compare: ['ES', 'PT', 'NL', 'HU'] });
  });
  it('compare > 10 is truncated to 10 with a console warning; duplicates and EU removed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = parseScopeParams(new URLSearchParams('compare=pt,PT,NL,HU,AT,BE,DE,FR,IT,SE,DK,FI,EU27_2020'));
    expect(s.compare).toEqual(['PT', 'NL', 'HU', 'AT', 'BE', 'DE', 'FR', 'IT', 'SE', 'DK']);
    expect(warn).toHaveBeenCalledOnce();
  });
  it('empty compare param means no compare countries', () => {
    expect(parseScopeParams(new URLSearchParams('compare=')).compare).toEqual([]);
  });
  it('unknown period falls back to default', () => {
    expect(parseScopeParams(new URLSearchParams('period=1999')).period).toBe('2024');
    expect(parseScopeParams(new URLSearchParams('period=avg')).period).toBe('2021-2024');
    expect(parseScopeParams(new URLSearchParams('period=2025-2022')).period).toBe('2022-2025');
  });
  it('rejects malformed codes', () => {
    expect(parseScopeParams(new URLSearchParams('geo=<script>&nace=a b')).geo).toBe('ES');
  });
  it('serialises only non-default values and keeps other params', () => {
    const base = new URLSearchParams('cmp.mode=sector');
    const p = scopeToParams({ geo: 'BE', nace: 'C19', period: '2024', compare: [] }, base);
    expect(p.get('geo')).toBe('BE');
    expect(p.get('period')).toBeNull();
    expect(p.get('compare')).toBe('');
    expect(p.get('cmp.mode')).toBe('sector');
  });
});

describe('screen params', () => {
  it('reads namespaced values typed by defaults', () => {
    const p = new URLSearchParams('scr.minMargin=5&scr.strict=1&scr.sort=margin&other=1');
    expect(parseScreenParams(p, 'scr', { minMargin: null as number | null, strict: false, sort: 'score' })).toEqual({ minMargin: 5, strict: true, sort: 'margin' });
  });
  it('ignores garbage numbers', () => {
    expect(parseScreenParams(new URLSearchParams('scr.n=abc'), 'scr', { n: 3 })).toEqual({ n: 3 });
  });
});

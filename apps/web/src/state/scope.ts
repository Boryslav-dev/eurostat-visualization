import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { DEFAULT_SCOPE, EU_AGGREGATE, MAX_COMPARE_COUNTRIES, PERIODS, type Period } from '@atlas/domain';

export interface Scope {
  geo: string;
  nace: string;
  period: Period;
  compare: string[];
}

const CODE = /^[A-Z0-9_\-]{1,24}$/;
export const SCOPE_KEYS = ['geo', 'nace', 'period', 'compare'] as const;

const code = (raw: string | null, fallback: string) => {
  const v = (raw ?? '').trim().toUpperCase();
  return CODE.test(v) ? v : fallback;
};

export function parseCompareList(raw: string | null): string[] {
  if (raw === null) return [...DEFAULT_SCOPE.compare];
  const list = [...new Set(raw.split(',').map((s) => s.trim().toUpperCase()).filter((s) => CODE.test(s) && s !== EU_AGGREGATE))];
  if (list.length > MAX_COMPARE_COUNTRIES) {
    console.warn(`[atlas] compare: не более ${MAX_COMPARE_COUNTRIES} стран, лишние отброшены`);
    return list.slice(0, MAX_COMPARE_COUNTRIES);
  }
  return list;
}

/** Context scope from the URL; anything invalid falls back to DEFAULT_SCOPE. */
export function parseScopeParams(p: URLSearchParams): Scope {
  const period = (p.get('period') ?? '').toLowerCase();
  return {
    geo: code(p.get('geo'), DEFAULT_SCOPE.country),
    nace: code(p.get('nace'), DEFAULT_SCOPE.nace),
    period: (PERIODS as readonly string[]).includes(period) ? (period as Period) : (DEFAULT_SCOPE.period as Period),
    compare: parseCompareList(p.get('compare')),
  };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Writes scope into params (default values are omitted to keep links short); other params are kept. */
export function scopeToParams(s: Scope, base: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams(base);
  const set = (k: string, v: string, def: string) => (v === def ? p.delete(k) : p.set(k, v));
  set('geo', s.geo, DEFAULT_SCOPE.country);
  set('nace', s.nace, DEFAULT_SCOPE.nace);
  set('period', s.period, DEFAULT_SCOPE.period);
  if (sameList(s.compare, DEFAULT_SCOPE.compare)) p.delete('compare');
  else p.set('compare', s.compare.join(','));
  return p;
}

export function useScope(): [Scope, (patch: Partial<Scope>) => void] {
  const [params, setParams] = useSearchParams();
  const key = SCOPE_KEYS.map((k) => params.get(k) ?? '\u0000').join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scope = useMemo(() => parseScopeParams(params), [key]);
  const update = useCallback(
    (patch: Partial<Scope>) => setParams((prev) => scopeToParams({ ...parseScopeParams(prev), ...patch }, prev), { replace: false }),
    [setParams],
  );
  return [scope, update];
}

/** Geos shown side by side: primary, compare (without primary), EU-27. */
export const scopeGeos = (s: Pick<Scope, 'geo' | 'compare'>) => [...new Set([s.geo, ...s.compare, EU_AGGREGATE])];

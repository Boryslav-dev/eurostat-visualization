import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

type Prim = string | number | boolean | null;
export type ScreenDefaults = Record<string, Prim>;

function decode(raw: string | null, def: Prim): Prim {
  if (raw === null) return def;
  if (typeof def === 'boolean') return raw === '1' || raw === 'true';
  if (typeof def === 'number' || def === null) {
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : def;
  }
  return raw.slice(0, 200);
}

/** Screen filters live in the URL under `<ns>.<key>`; types follow the defaults (null default = optional number). */
export function parseScreenParams<T extends ScreenDefaults>(p: URLSearchParams, ns: string, defaults: T): T {
  const out: Record<string, Prim> = {};
  for (const [k, def] of Object.entries(defaults)) out[k] = decode(p.get(`${ns}.${k}`), def);
  return out as T;
}

export function screenToParams<T extends ScreenDefaults>(values: T, ns: string, defaults: T, base: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams(base);
  for (const [k, v] of Object.entries(values)) {
    const key = `${ns}.${k}`;
    if (v === defaults[k]) p.delete(key);
    else p.set(key, v === null ? '' : typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  }
  return p;
}

export function useScreenParams<T extends ScreenDefaults>(ns: string, defaults: T): [T, (patch: Partial<T>) => void, () => void] {
  const [params, setParams] = useSearchParams();
  const key = Object.keys(defaults)
    .map((k) => params.get(`${ns}.${k}`) ?? '\u0000')
    .join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const values = useMemo(() => parseScreenParams(params, ns, defaults), [key, ns]);
  const update = useCallback(
    (patch: Partial<T>) => setParams((prev) => screenToParams({ ...parseScreenParams(prev, ns, defaults), ...patch }, ns, defaults, prev), { replace: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams, ns],
  );
  const reset = useCallback(() => setParams((prev) => screenToParams(defaults, ns, defaults, prev), { replace: true }), [setParams, ns, defaults]);
  return [values, update, reset];
}

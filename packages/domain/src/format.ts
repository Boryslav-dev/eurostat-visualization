import type { Num } from './types.ts';

const cache = new Map<string, Intl.NumberFormat>();
function nf(min: number, max: number, style?: 'currency'): Intl.NumberFormat {
  const key = `${min}|${max}|${style ?? ''}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('ru-RU', {
      minimumFractionDigits: min,
      maximumFractionDigits: max,
      ...(style ? { style, currency: 'EUR' } : {}),
    });
    cache.set(key, f);
  }
  return f;
}

const isNum = (v: Num | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

export function fmtNum(v: Num | undefined, digits = 0): string {
  return isNum(v) ? nf(digits, digits).format(v) : '—';
}

export function fmtPct(v: Num | undefined, digits = 2): string {
  return isNum(v) ? `${nf(digits, digits).format(v)}%` : '—';
}

export function fmtEur(v: Num | undefined, digits = 0): string {
  return isNum(v) ? nf(digits, digits, 'currency').format(v) : '—';
}

export function fmtSigned(v: Num | undefined, digits = 2, suffix = ''): string {
  if (!isNum(v)) return '—';
  const s = nf(digits, digits).format(Math.abs(v));
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${s}${suffix}`;
}

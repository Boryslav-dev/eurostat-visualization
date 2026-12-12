import { DEFAULT_SCOPE, EU_AGGREGATE, MAX_COMPARE_COUNTRIES, PERIODS, REGIONAL_PARENT_BY_SECTION } from '@atlas/domain';
import type { Catalog } from './context.ts';
import { badRequest } from './problem.ts';

export interface Scope {
  geo: string;
  nace: string;
  period: string;
  compare: string[];
}

const CODE = /^[A-Z0-9_\-]{1,24}$/;

export function parseCompare(raw: string | undefined | null, cat: Catalog, fallback: readonly string[] = DEFAULT_SCOPE.compare): string[] {
  if (raw === undefined || raw === null) return [...fallback];
  const list = [...new Set(raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))].filter((c) => c !== EU_AGGREGATE);
  if (list.length > MAX_COMPARE_COUNTRIES) throw badRequest('too_many_compare', `Не более ${MAX_COMPARE_COUNTRIES} стран сравнения`, { max: MAX_COMPARE_COUNTRIES });
  const unknown = list.filter((c) => !CODE.test(c) || !cat.countries.has(c));
  if (unknown.length) throw badRequest('unknown_code', `Неизвестные коды стран: ${unknown.join(', ')}`, { field: 'compare', codes: unknown });
  return list;
}

export function parseGeo(raw: string | undefined, cat: Catalog, field = 'geo'): string {
  const geo = (raw ?? DEFAULT_SCOPE.country).toUpperCase();
  if (!CODE.test(geo) || !cat.countries.has(geo)) throw badRequest('unknown_code', `Неизвестный код страны: ${geo}`, { field, codes: [geo] });
  return geo;
}

export function parseNace(raw: string | undefined, cat: Catalog, field = 'nace'): string {
  const nace = (raw ?? DEFAULT_SCOPE.nace).toUpperCase();
  if (!CODE.test(nace) || !cat.nace.has(nace)) throw badRequest('unknown_code', `Неизвестный код NACE: ${nace}`, { field, codes: [nace] });
  return nace;
}

/** Year 2021…2025, legacy 'avg', or an absolute range 'YYYY-YYYY' inside 2021…2025 (from < to). */
export function parsePeriod(raw: string | undefined): string {
  const p = (raw ?? DEFAULT_SCOPE.period).toLowerCase();
  if ((PERIODS as readonly string[]).includes(p)) return p;
  const m = /^(\d{4})-(\d{4})$/.exec(p);
  const years = (PERIODS as readonly string[]).filter((x) => x !== 'avg');
  if (m && years.includes(m[1]!) && years.includes(m[2]!) && m[1]! < m[2]!) return p;
  throw badRequest('unknown_period', `Период: год ${years[0]}–${years[years.length - 1]} или диапазон вида 2021-2024`, { field: 'period' });
}

export function parseScope(q: Record<string, string | undefined>, cat: Catalog): Scope {
  return { geo: parseGeo(q.geo, cat), nace: parseNace(q.nace, cat), period: parsePeriod(q.period), compare: parseCompare(q.compare, cat) };
}

/** Regional group for a NACE code (spec REGIONAL_PARENT_BY_SECTION). */
export function regionalGroupFor(nace: string): { group: string | null; mappedFrom: string | null } {
  if (nace === DEFAULT_SCOPE.nace) return { group: nace, mappedFrom: null };
  if ((Object.values(REGIONAL_PARENT_BY_SECTION) as string[]).includes(nace)) return { group: nace, mappedFrom: null };
  const section = nace[0]!;
  const group = (REGIONAL_PARENT_BY_SECTION as Record<string, string>)[section] ?? null;
  return { group, mappedFrom: group ? section : null };
}

/** Geos for a comparison: primary, then compare (deduped), then EU aggregate. */
export function comparisonGeos(s: Pick<Scope, 'geo' | 'compare'>): string[] {
  return [...new Set([s.geo, ...s.compare, EU_AGGREGATE])];
}

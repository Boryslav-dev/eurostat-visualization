import type pg from 'pg';
import type { Unit } from '@atlas/domain';

export interface PointRec {
  kind: string;
  geo: string;
  code: string;
  period: string;
  value: number | null;
  flags: string;
  dataset: string | null;
  meta: Record<string, unknown>;
}

/** Point series published in series_points (base kinds; adjusted variants are `<kind>:<ADJ>`). */
export const POINT_KINDS: Record<string, { unit: Unit; base?: string; label: string }> = {
  'pop.total': { unit: 'persons', label: 'Население' },
  'sts.real_index': { unit: 'index', base: '2021=100', label: 'Индекс объёма STS, годовой' },
  'sts.monthly_index': { unit: 'index', base: '2021=100', label: 'Индекс объёма STS, месячный' },
  'sts.turnover_index': { unit: 'index', base: '2021=100', label: 'Индекс оборота STS' },
  'cons.real_growth_pct': { unit: 'percent', label: 'Реальный рост потребления домохозяйств' },
  'cons.spend_per_capita': { unit: 'eur', label: 'Потребление на жителя' },
  'proj.population': { unit: 'persons', label: 'Прогноз населения (EUROPOP)' },
  'lab.hourly_total': { unit: 'eur_per_hour', label: 'Стоимость часа труда' },
  'lab.hourly_nonwage': { unit: 'eur_per_hour', label: 'Неденежная часть стоимости часа' },
  'tax.cit': { unit: 'percent', label: 'Налог на прибыль' },
  'tax.cit_dividend': { unit: 'percent', label: 'Прибыль + дивиденды' },
  'tax.vat': { unit: 'percent', label: 'НДС стандартная ставка' },
  'tax.oecd_wedge': { unit: 'percent', label: 'Налоговый клин OECD' },
  'tax.low_wage_wedge': { unit: 'percent', label: 'Налоговый клин, низкая зарплата' },
  'dig.dii_pct': { unit: 'percent', label: 'Цифровая интенсивность' },
  'conc.cr4_employment': { unit: 'percent', label: 'CR4 по занятости' },
  'bd.s1': { unit: 'percent', label: 'Выживаемость 1 год' },
  'bd.s3': { unit: 'percent', label: 'Выживаемость 3 года' },
  'bd.s5': { unit: 'percent', label: 'Выживаемость 5 лет' },
  'imp.share': { unit: 'percent', label: 'Доля импорта в ресурсах продукта' },
  ...Object.fromEntries(
    ['demand', 'skills', 'energy', 'digital', 'labor', 'business', 'transport', 'finance', 'uncertainty'].map((k) => [`eib.${k}`, { unit: 'percent' as Unit, label: `EIBIS: ${k}` }]),
  ),
};

export const ADJUSTMENTS = ['SCA', 'CA', 'NSA'] as const;

export async function loadPoints(
  pool: pg.Pool,
  snap: string,
  q: { kinds: string[]; geos: string[]; codes: string[]; from?: string | null; to?: string | null },
): Promise<PointRec[]> {
  const { rows } = await pool.query<PointRec>(
    `SELECT kind, geo, code, period, value::float8 AS value, flags, dataset, meta
     FROM series_points
     WHERE snapshot_id = $1 AND kind = ANY($2::text[]) AND geo = ANY($3::text[]) AND code = ANY($4::text[])
       AND ($5::text IS NULL OR period >= $5) AND ($6::text IS NULL OR period <= $6)
     ORDER BY geo, kind, code, period`,
    [snap, q.kinds, q.geos, q.codes, q.from ?? null, q.to ?? null],
  );
  return rows;
}

/** Kinds to try, best first, for a base metric: explicit adjustment, else preference order. */
export function kindCandidates(metric: string, adjustment: string | null | undefined, prefer: readonly string[] = ['SCA', 'CA', '', 'NSA']): string[] {
  if (adjustment) return [adjustment === 'none' ? metric : `${metric}:${adjustment}`];
  return prefer.map((a) => (a ? `${metric}:${a}` : metric));
}

/** First candidate kind with any non-null value for (geo, code). */
export function pickSeries(recs: PointRec[], geo: string, code: string, candidates: string[]): { kind: string | null; points: PointRec[] } {
  for (const kind of candidates) {
    const pts = recs.filter((r) => r.kind === kind && r.geo === geo && r.code === code);
    if (pts.some((p) => p.value !== null)) return { kind, points: pts };
  }
  return { kind: null, points: [] };
}

export const adjustmentOf = (kind: string | null) => (kind?.includes(':') ? kind.split(':')[1]! : kind ? 'unspecified' : null);

/** Missing periods between the first and last observation (monthly YYYY-MM or annual YYYY). */
export function gaps(periods: string[]): string[] {
  if (periods.length < 2) return [];
  const sorted = [...periods].sort();
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const have = new Set(sorted);
  const out: string[] = [];
  if (/^\d{4}-\d{2}$/.test(first) && /^\d{4}-\d{2}$/.test(last)) {
    let y = Number(first.slice(0, 4));
    let m = Number(first.slice(5));
    const end = Number(last.slice(0, 4)) * 12 + Number(last.slice(5));
    while (y * 12 + m <= end) {
      const p = `${y}-${String(m).padStart(2, '0')}`;
      if (!have.has(p)) out.push(p);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  } else if (/^\d{4}$/.test(first) && /^\d{4}$/.test(last)) {
    for (let y = Number(first); y <= Number(last); y++) if (!have.has(String(y))) out.push(String(y));
  }
  return out;
}

export const toPoint = (r: PointRec) => ({ period: r.period, value: r.value, flags: r.flags ? [...new Set(r.flags.split(''))] : [] });

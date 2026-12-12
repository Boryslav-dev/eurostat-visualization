import type pg from 'pg';
import { EU_AGGREGATE } from '@atlas/domain';
import { FACT_SELECT, METRICS, type FactRow } from '../metrics.ts';

const COLS = `geo, nace, period, ${FACT_SELECT}, flags, reasons, sources`;

export function emptyFact(geo: string, nace: string, period: string): FactRow {
  return { geo, nace, period, flags: {}, reasons: {}, sources: {} };
}

/** Facts for several geos of one nace/period, keyed by geo. */
export async function factsFor(pool: pg.Pool, snap: string, geos: string[], nace: string, period: string): Promise<Map<string, FactRow>> {
  const { rows } = await pool.query<FactRow>(
    `SELECT ${COLS} FROM market_facts WHERE snapshot_id = $1 AND geo = ANY($2::text[]) AND nace = $3 AND period = $4`,
    [snap, geos, nace, period],
  );
  return new Map(rows.map((r) => [r.geo, r]));
}

export type SortKey = string;
export interface PageOpts {
  mode: 'country' | 'sector';
  geo: string;
  nace: string;
  period: string;
  sort: SortKey;
  dir: 'asc' | 'desc';
  limit: number;
  offset: number;
}

/** Sort keys are resolved from an allowlist before reaching SQL. */
export function sortColumn(sort: SortKey): string | null {
  if (sort === 'geo' || sort === 'nace') return sort;
  return METRICS[sort]?.col ?? null;
}

/**
 * Ranked comparison page. country mode: every country (EU aggregate excluded) for one nace;
 * sector mode: every NACE for one country. Nulls always sort last, ties break on code.
 */
export async function factsPage(pool: pg.Pool, snap: string, o: PageOpts, naceAllow?: string[]): Promise<{ rows: FactRow[]; total: number }> {
  const col = sortColumn(o.sort);
  if (!col) throw new Error('sort not allowlisted');
  const dir = o.dir === 'asc' ? 'ASC' : 'DESC';
  const where =
    o.mode === 'country'
      ? `snapshot_id = $1 AND period = $2 AND nace = $3 AND geo <> '${EU_AGGREGATE}'`
      : `snapshot_id = $1 AND period = $2 AND geo = $3 AND ($4::text[] IS NULL OR nace = ANY($4::text[]))`;
  const params: unknown[] = o.mode === 'country' ? [snap, o.period, o.nace] : [snap, o.period, o.geo, naceAllow ?? null];
  const n = params.length;
  const [page, count] = await Promise.all([
    pool.query<FactRow>(
      `SELECT ${COLS} FROM market_facts WHERE ${where} ORDER BY ${col} ${dir} NULLS LAST, geo, nace LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, o.limit, o.offset],
    ),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM market_facts WHERE ${where}`, params),
  ]);
  return { rows: page.rows, total: count.rows[0]!.n };
}

/** All facts of one period (every geo × nace), used by the opportunity index. */
export async function factsForPeriod(pool: pg.Pool, snap: string, period: string): Promise<FactRow[]> {
  const { rows } = await pool.query<FactRow>(`SELECT ${COLS} FROM market_facts WHERE snapshot_id = $1 AND period = $2`, [snap, period]);
  return rows;
}

import { toCsv } from '@atlas/connectors';
import type { Catalog } from './context.ts';
import { METRICS } from './metrics.ts';
import type { MarketRow } from './metrics.ts';

const snake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);

/** CSV column for a metric: snake_case key + unit, e.g. margin → margin_percent. */
export const csvColumn = (key: string) => `${snake(key)}_${METRICS[key]!.unit}`;

/**
 * Markets export: same rows/order as /markets/compare. UTF-8 BOM, RFC 4180, '.' decimals,
 * empty cell for null, formula-injection guard (via connectors toCsv), snapshot id per row.
 */
export function marketsCsv(rows: MarketRow[], metrics: string[], cat: Catalog): string {
  const header = ['geo', 'geo_name', 'nace', 'nace_name', 'period', ...metrics.map(csvColumn), 'snapshot_id'];
  const body = rows.map((r) => [
    r.geo,
    cat.countries.get(r.geo)?.nameRu ?? '',
    r.nace,
    cat.nace.get(r.nace)?.nameRu ?? '',
    r.period,
    ...metrics.map((k) => r.metrics[k]?.value ?? null),
    cat.snapshotId,
  ]);
  return toCsv(header, body);
}

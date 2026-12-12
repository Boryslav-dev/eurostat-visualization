import type pg from 'pg';
import { COUNTRY_CODES, EU_AGGREGATE, REGION_GROUPS } from '@atlas/domain';
import { getActiveSnapshotId } from '@atlas/db';
import { unavailable } from './problem.ts';

export interface CountryInfo {
  code: string;
  nameRu: string | null;
  nameOriginal: string | null;
  kind: 'country' | 'eu_aggregate';
}
export interface NaceInfo {
  code: string;
  nameRu: string | null;
  nameOriginal: string | null;
  parent: string | null;
  isAggregate: boolean;
}

export interface Catalog {
  snapshotId: string;
  createdAt: string;
  countries: Map<string, CountryInfo>;
  nace: Map<string, NaceInfo>;
  coicop: { code: string; nameRu: string | null }[];
  regionGroups: { code: string; nameRu: string | null; nameOriginal: string | null }[];
}

const TTL_MS = 30_000;
let cached: { at: number; cat: Catalog } | null = null;

/** Active snapshot + catalogues, cached briefly; rebuilt when the active snapshot changes. */
export async function getCatalog(pool: pg.Pool, force = false): Promise<Catalog> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.cat;
  const snapshotId = await getActiveSnapshotId(pool);
  if (!snapshotId) throw unavailable('no_snapshot', 'Нет опубликованного снимка данных. Выполните импорт: pnpm atlas bootstrap');
  if (cached && cached.cat.snapshotId === snapshotId) {
    cached.at = Date.now();
    return cached.cat;
  }
  const [snap, geos, naces, coicop] = await Promise.all([
    pool.query<{ created_at: Date }>(`SELECT created_at FROM published_snapshots WHERE id = $1`, [snapshotId]),
    pool.query<{ code: string; name_ru: string | null; name_original: string | null; kind: string }>(
      `SELECT DISTINCT ON (g.code) g.code, g.name_ru, g.name_original, g.kind
       FROM geographies g JOIN (SELECT DISTINCT geo FROM market_facts WHERE snapshot_id = $1) f ON f.geo = g.code
       WHERE g.kind IN ('country', 'eu_aggregate') ORDER BY g.code, g.name_ru NULLS LAST`,
      [snapshotId],
    ),
    pool.query<{ code: string; name_ru: string | null; name_original: string | null; parent_code: string | null; is_aggregate: boolean; sort_order: number | null }>(
      `SELECT m.code, m.name_ru, m.name_original, m.parent_code, m.is_aggregate, m.sort_order
       FROM classification_members m JOIN classifications c ON c.id = m.classification_id AND c.code = 'NACE_R2'
       WHERE m.code IN (SELECT DISTINCT nace FROM market_facts WHERE snapshot_id = $1) OR m.code = ANY($2::text[])
       ORDER BY m.code`,
      [snapshotId, [...REGION_GROUPS]],
    ),
    pool.query<{ code: string; name_ru: string | null }>(
      `SELECT m.code, m.name_ru FROM classification_members m JOIN classifications c ON c.id = m.classification_id AND c.code = 'COICOP' ORDER BY (m.code <> 'TOTAL'), m.code`,
    ),
  ]);
  const catalogueOrder = new Map<string, number>([[EU_AGGREGATE, -1], ...COUNTRY_CODES.map((c, i) => [c, i] as [string, number])]);
  const countries = new Map<string, CountryInfo>();
  for (const g of geos.rows.sort((a, b) => (catalogueOrder.get(a.code) ?? 99) - (catalogueOrder.get(b.code) ?? 99))) {
    countries.set(g.code, { code: g.code, nameRu: g.name_ru, nameOriginal: g.name_original, kind: g.kind === 'eu_aggregate' ? 'eu_aggregate' : 'country' });
  }
  const nace = new Map<string, NaceInfo>();
  for (const n of naces.rows) nace.set(n.code, { code: n.code, nameRu: n.name_ru, nameOriginal: n.name_original, parent: n.parent_code, isAggregate: n.is_aggregate });
  const cat: Catalog = {
    snapshotId,
    createdAt: snap.rows[0]!.created_at.toISOString(),
    countries,
    nace,
    coicop: coicop.rows.map((r) => ({ code: r.code, nameRu: r.name_ru })),
    regionGroups: REGION_GROUPS.map((code) => ({ code, nameRu: nace.get(code)?.nameRu ?? null, nameOriginal: nace.get(code)?.nameOriginal ?? null })),
  };
  cached = { at: Date.now(), cat };
  return cat;
}

export function resetCatalogCache() {
  cached = null;
}

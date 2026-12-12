import { createHash } from 'node:crypto';
import type pg from 'pg';
import { GISCO_ATTRIBUTION, bbox, fetchGeoJson, giscoCountriesUrl, giscoNutsUrl, roundGeometry, type FeatureCollection } from '@atlas/connectors';
import { COUNTRY_CODES } from '@atlas/domain';
import { COUNTRY_GEO_VERSION, NUTS_GEO_VERSION, ensureDataset, ensureGeographies, ensureSource } from './catalog.ts';
import { ensureRelease, finishRun, startRun } from './run.ts';

export const GISCO_SOURCE = 'gisco';
const RESOLUTION = '20M';
/** European context window for country outlines (lng/lat). */
const EUROPE = { minLng: -32, maxLng: 45, minLat: 27, maxLat: 72 };
type Geometry = FeatureCollection['features'][number]['geometry'];
const inWindow = (b: [number, number, number, number]) => b[2] > EUROPE.minLng && b[0] < EUROPE.maxLng && b[3] > EUROPE.minLat && b[1] < EUROPE.maxLat;
/** Keep only the polygons of a geometry that intersect the European window (drops overseas territories). */
export function clipToEurope(g: Geometry): Geometry | null {
  if (g.type === 'Polygon') return inWindow(bbox(g)) ? g : null;
  const polys = (g.coordinates as unknown[]).filter((p) => inWindow(bbox({ type: 'Polygon', coordinates: p })));
  return polys.length ? { type: 'MultiPolygon', coordinates: polys } : null;
}
const toIso = (c: string) => (c === 'UK' ? 'GB' : c === 'EL' ? 'GR' : c);
const NUTS_COUNTRIES = new Set<string>(COUNTRY_CODES.map((c) => (c === 'GB' ? 'UK' : c)));

export interface GiscoResult {
  dataset: string;
  created: boolean;
  boundaries: number;
}

async function storeLayer(
  pool: pg.Pool,
  dataset: string,
  url: string,
  version: string,
  pick: (fc: FeatureCollection) => { code: string; kind: 'country' | 'nuts3'; nameOriginal: string | null; countryCode: string; geometry: FeatureCollection['features'][number]['geometry'] }[],
  fetchImpl?: typeof fetch,
): Promise<GiscoResult> {
  const fc = await fetchGeoJson(url, fetchImpl);
  const items = pick(fc);
  const checksum = createHash('sha256').update(JSON.stringify(items.map((i) => [i.code, i.geometry]))).digest('hex');
  const client = await pool.connect();
  const runId = await startRun(client, 'gisco-ingest', GISCO_SOURCE, { dataset, url });
  try {
    await client.query('BEGIN');
    const dsId = await ensureDataset(client, GISCO_SOURCE, dataset, `GISCO ${dataset}`, 'https://gisco-services.ec.europa.eu/distribution/v2/');
    const rel = await ensureRelease(client, dsId, checksum, runId, null, { url, version, resolution: RESOLUTION, features: items.length });
    if (!rel.created) {
      await client.query('COMMIT');
      await finishRun(client, runId, 'skipped', { reason: 'unchanged' });
      return { dataset, created: false, boundaries: 0 };
    }
    const geoIds = await ensureGeographies(
      client,
      items.map((i) =>
        i.kind === 'country'
          ? { scheme: 'ISO3166' as const, version: COUNTRY_GEO_VERSION, code: i.code, kind: 'country' as const, nameOriginal: i.nameOriginal, countryCode: i.code }
          : { scheme: 'NUTS' as const, version: NUTS_GEO_VERSION, code: i.code, kind: 'nuts3' as const, nameOriginal: i.nameOriginal, countryCode: i.countryCode },
      ),
    );
    await client.query(
      `INSERT INTO boundaries (geography_id, release_id, version, resolution, source_crs, geojson, bbox, attribution)
       SELECT g, $1, $2, $3, 'EPSG:4326', j::jsonb, ARRAY[b1,b2,b3,b4]::numeric[], $4
       FROM unnest($5::int[], $6::text[], $7::float8[], $8::float8[], $9::float8[], $10::float8[]) AS t(g, j, b1, b2, b3, b4)
       ON CONFLICT (geography_id, version, resolution) DO UPDATE SET geojson = EXCLUDED.geojson, bbox = EXCLUDED.bbox, release_id = EXCLUDED.release_id`,
      [
        rel.id,
        version,
        RESOLUTION,
        GISCO_ATTRIBUTION,
        items.map((i) => geoIds.get(i.code)!),
        items.map((i) => JSON.stringify(roundGeometry(i.geometry, 4))),
        ...[0, 1, 2, 3].map((k) => items.map((i) => bbox(i.geometry)[k]!)),
      ],
    );
    await client.query(`UPDATE dataset_releases SET row_count = $2, status = 'published' WHERE id = $1`, [rel.id, items.length]);
    await client.query('COMMIT');
    await finishRun(client, runId, 'succeeded', { boundaries: items.length });
    return { dataset, created: true, boundaries: items.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    await finishRun(client, runId, 'failed', {}, (err as Error).message).catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Load NUTS 3 (2024 and 2021 — the snapshot mixes both code sets) and European country outlines. */
export async function ingestGisco(pool: pg.Pool, opts: { fetchImpl?: typeof fetch; log?: (m: string) => void } = {}): Promise<GiscoResult[]> {
  const log = opts.log ?? (() => {});
  const c = await pool.connect();
  try {
    await ensureSource(c, { code: GISCO_SOURCE, name: 'GISCO — Eurostat geographic information', website: 'https://ec.europa.eu/eurostat/web/gisco', accessMode: 'open', licenseNote: GISCO_ATTRIBUTION });
  } finally {
    c.release();
  }
  const out: GiscoResult[] = [];
  for (const year of ['2024', '2021'] as const) {
    const r = await storeLayer(pool, `NUTS_RG_${RESOLUTION}_${year}_4326_LEVL_3`, giscoNutsUrl(year, 3, RESOLUTION), year, (fc) =>
      fc.features
        .filter((f) => NUTS_COUNTRIES.has(String(f.properties.CNTR_CODE)))
        .map((f) => ({ code: String(f.properties.NUTS_ID), kind: 'nuts3' as const, nameOriginal: (f.properties.NAME_LATN as string) ?? null, countryCode: toIso(String(f.properties.CNTR_CODE)), geometry: clipToEurope(f.geometry) }))
        .filter((i): i is typeof i & { geometry: Geometry } => i.geometry !== null),
    opts.fetchImpl);
    log(`  ${r.created ? '+' : '='} ${r.dataset}: ${r.boundaries} boundaries`);
    out.push(r);
  }
  const r = await storeLayer(pool, `CNTR_RG_${RESOLUTION}_2024_4326`, giscoCountriesUrl('2024', RESOLUTION), '2024', (fc) =>
    fc.features
      .map((f) => {
        const code = toIso(String(f.properties.CNTR_ID));
        return { code, kind: 'country' as const, nameOriginal: (f.properties.NAME_ENGL as string) ?? null, countryCode: code, geometry: clipToEurope(f.geometry) };
      })
      .filter((i): i is typeof i & { geometry: Geometry } => i.geometry !== null),
  opts.fetchImpl);
  log(`  ${r.created ? '+' : '='} ${r.dataset}: ${r.boundaries} boundaries`);
  out.push(r);
  return out;
}

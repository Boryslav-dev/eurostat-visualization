import { createHash } from 'node:crypto';
import type pg from 'pg';
import { decodeJsonStat, fetchEurostat, type FetchOptions } from '@atlas/connectors';
import { COUNTRY_CODES, EU_AGGREGATE } from '@atlas/domain';
import { COUNTRY_GEO_VERSION, ensureClassification, ensureDataset, ensureGeographies, ensureMembers, ensureMetrics, ensureSource, isNaceAggregate, naceParent, NUTS_GEO_VERSION } from './catalog.ts';
import { DEFAULT_GEOS, FAMILIES, type FamilyRequest, type MappedRow } from './eurostat-families.ts';
import { ObservationBuffer } from './series.ts';
import { NACE_EXTRA } from './nace-extra.ts';
import { ensureRelease, finishRun, startRun } from './run.ts';

export const EUROSTAT_SOURCE = 'eurostat';

export interface EurostatIngestOptions {
  geos?: string[];
  sinceYear?: number;
  fetch?: FetchOptions;
  log?: (msg: string) => void;
}

export interface EurostatIngestResult {
  family: string;
  dataset: string;
  releaseId: number | null;
  created: boolean;
  rows: number;
  status: 'succeeded' | 'failed' | 'skipped';
  error?: string;
}

type Q = Pick<pg.PoolClient, 'query'>;

async function regionsByCountry(q: Q): Promise<Record<string, string[]>> {
  const r = await q.query<{ country_code: string; codes: string[] }>(
    `SELECT country_code, array_agg(code ORDER BY code) AS codes FROM geographies WHERE kind = 'nuts3' GROUP BY country_code`,
  );
  return Object.fromEntries(r.rows.map((x) => [x.country_code, x.codes]));
}

/** NACE codes already in the atlas catalogue (from the legacy labels); null when the catalogue is empty. */
async function naceAllowlist(q: Q): Promise<Set<string> | null> {
  const r = await q.query<{ code: string }>(
    `SELECT m.code FROM classification_members m JOIN classifications c ON c.id = m.classification_id
     WHERE c.code = 'NACE_R2' AND (m.name_ru IS NOT NULL OR m.name_original IS NOT NULL)`,
  );
  return r.rows.length ? new Set(r.rows.map((x) => x.code)) : null;
}

async function geoIds(q: Q): Promise<Map<string, number>> {
  const r = await q.query<{ id: number; code: string }>(`SELECT id, code FROM geographies`);
  return new Map(r.rows.map((x) => [x.code, x.id]));
}

function checkRequired(family: string, dataset: string, categories: Record<string, string[]>, required: Record<string, string[]>) {
  for (const [dim, codes] of Object.entries(required)) {
    const have = categories[dim];
    if (!have) continue; // dimension filtered to a single value may still be present; absent means not applicable to this dataset
    const missing = codes.filter((c) => !have.includes(c));
    // Only fail if *none* of the requested codes came back — Eurostat drops empty categories from filtered responses.
    if (missing.length === codes.length) throw new Error(`${family}/${dataset}: none of ${dim}=${codes.join(',')} present in response`);
  }
}

/**
 * Fetch Eurostat families, decode JSON-stat and stage one release per dataset (keyed by payload checksum).
 * A failing family is recorded and does not abort the others; already-published snapshots are untouched.
 */
export async function ingestEurostat(pool: pg.Pool, families: string[], opts: EurostatIngestOptions = {}): Promise<EurostatIngestResult[]> {
  const log = opts.log ?? (() => {});
  const geos = opts.geos ?? DEFAULT_GEOS;
  const sinceYear = opts.sinceYear ?? 2021;
  const results: EurostatIngestResult[] = [];
  const setup = await pool.connect();
  let ctxRegions: Record<string, string[]>;
  let naceAllow: Set<string> | null = null;
  try {
    await ensureSource(setup, { code: EUROSTAT_SOURCE, name: 'Eurostat Statistics API', website: 'https://ec.europa.eu/eurostat', accessMode: 'open', licenseNote: 'CC BY 4.0, © European Union' });
    await ensureMetrics(setup);
    await ensureGeographies(setup, [
      ...COUNTRY_CODES.map((c) => ({ scheme: 'ISO3166' as const, version: COUNTRY_GEO_VERSION, code: c, kind: 'country' as const, countryCode: c })),
      { scheme: 'EU' as const, version: COUNTRY_GEO_VERSION, code: EU_AGGREGATE, kind: 'eu_aggregate' as const },
    ]);
    ctxRegions = await regionsByCountry(setup);
    // Extra catalogue codes (names make them part of the allowlist below).
    const naceCls = await ensureClassification(setup, 'NACE_R2', 'NACE_REV_2', 'NACE Rev. 2 (incl. Eurostat aggregates)');
    await ensureMembers(setup, naceCls, Object.entries(NACE_EXTRA).map(([code, nameRu]) => ({ code, nameRu, parentCode: naceParent(code) })));
    naceAllow = await naceAllowlist(setup);
  } finally {
    setup.release();
  }

  for (const family of families) {
    const spec = FAMILIES[family];
    if (!spec) throw new Error(`Unknown family "${family}". Known: ${Object.keys(FAMILIES).join(', ')}`);
    const requests = spec.requests({ geos, sinceYear, regionsByCountry: ctxRegions });
    const byDataset = new Map<string, FamilyRequest[]>();
    for (const r of requests) byDataset.set(r.dataset, [...(byDataset.get(r.dataset) ?? []), r]);

    for (const [dataset, reqs] of byDataset) {
      const client = await pool.connect();
      const runId = await startRun(client, 'eurostat-ingest', EUROSTAT_SOURCE, { family, dataset, requests: reqs.map((r) => r.params) });
      try {
        // Fetch all slices for this dataset (bounded concurrency inside fetchEurostat).
        const settled = await Promise.allSettled(reqs.map((r) => fetchEurostat(r.dataset, r.params, opts.fetch)));
        const rows: MappedRow[] = [];
        const hash = createHash('sha256');
        let updated: string | null = null;
        let label: string | null = null;
        let failures = 0;
        const geoLabels: Record<string, string> = {};
        settled.forEach((s, i) => {
          if (s.status === 'rejected') {
            failures++;
            log(`  ✗ ${reqs[i]!.label}: ${(s.reason as Error).message.slice(0, 160)}`);
            return;
          }
          const decoded = decodeJsonStat(s.value.doc);
          Object.assign(geoLabels, (s.value.doc as { dimension?: { geo?: { category?: { label?: Record<string, string> } } } }).dimension?.geo?.category?.label ?? {});
          checkRequired(family, dataset, decoded.categories, spec.required);
          updated = decoded.datasetUpdated ?? updated;
          label = decoded.label ?? label;
          for (const row of decoded.rows) {
            const m = spec.map(row, dataset);
            if (m && (!m.classCode || !naceAllow || naceAllow.has(m.classCode))) rows.push({ ...m, flags: row.status ?? '' });
          }
          hash.update(JSON.stringify(decoded.rows));
        });
        if (failures === reqs.length) throw new Error(`all ${reqs.length} requests failed`);
        // Stored rows depend on the catalogue allowlist too: a larger catalogue must produce a new release.
        if (naceAllow) hash.update(JSON.stringify([...naceAllow].sort()));
        const checksum = hash.digest('hex');

        await client.query('BEGIN');
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`atlas:ingest:${dataset}`]);
        const datasetId = await ensureDataset(client, EUROSTAT_SOURCE, dataset, label, `https://ec.europa.eu/eurostat/databrowser/view/${dataset}/default/table`);
        const release = await ensureRelease(client, datasetId, checksum, runId, updated, { family, partial: failures > 0, failedSlices: failures });
        if (!release.created) {
          await client.query('COMMIT');
          await finishRun(client, runId, 'skipped', { reason: 'unchanged payload', rows: rows.length });
          results.push({ family, dataset, releaseId: release.id, created: false, rows: 0, status: 'skipped' });
          log(`  = ${dataset}: unchanged (${rows.length} rows)`);
          continue;
        }

        // Catalogue entries for codes seen in this payload.
        const naceCls = await ensureClassification(client, 'NACE_R2', 'NACE_REV_2', 'NACE Rev. 2 (incl. Eurostat aggregates)');
        const naceCodes = [...new Set(rows.map((r) => r.classCode).filter((c): c is string => !!c))];
        const members = await ensureMembers(client, naceCls, naceCodes.map((c) => ({ code: c, parentCode: naceParent(c), isAggregate: isNaceAggregate(c) })));
        for (const [kind, re] of [['nuts3', /^[A-Z]{2}[0-9A-Z]{3}$/], ['nuts2', /^[A-Z]{2}[0-9][0-9A-Z]$/]] as const) {
          const nuts = [...new Set(rows.map((r) => r.geo).filter((g) => re.test(g) && !/^E[AU]/.test(g)))];
          if (!nuts.length) continue;
          await client.query(
            `INSERT INTO geographies (scheme, version, code, kind, country_code, name_original)
             SELECT 'NUTS', $1, c, $3, CASE left(c,2) WHEN 'UK' THEN 'GB' WHEN 'EL' THEN 'GR' ELSE left(c,2) END, n FROM unnest($2::text[], $4::text[]) AS t(c, n)
             ON CONFLICT (scheme, version, code) DO UPDATE SET name_original = COALESCE(geographies.name_original, EXCLUDED.name_original)`,
            [NUTS_GEO_VERSION, nuts, kind, nuts.map((c) => geoLabels[c] ?? null)],
          );
        }
        const gids = await geoIds(client);
        const buf = new ObservationBuffer();
        let skipped = 0;
        for (const r of rows) {
          const geoId = gids.get(r.geo);
          if (geoId === undefined || (r.classCode && !members.has(r.classCode))) {
            skipped++;
            continue;
          }
          buf.add(
            { datasetId, metric: r.metric, geoId, classMemberId: r.classCode ? members.get(r.classCode)! : null, freq: r.freq, unit: r.unit, adjustment: r.adjustment ?? null, baseYear: r.baseYear ?? null, dims: r.dims ?? {} },
            { period: r.period, value: r.value, flags: r.flags ?? '' },
          );
        }
        const inserted = await buf.flush(client, () => release.id);
        await client.query(`UPDATE dataset_releases SET row_count = $2 WHERE id = $1`, [release.id, inserted]);
        await client.query('COMMIT');
        await finishRun(client, runId, 'succeeded', { rows: rows.length, inserted, skipped, failedSlices: failures, providerUpdated: updated });
        results.push({ family, dataset, releaseId: release.id, created: true, rows: inserted, status: 'succeeded' });
        log(`  + ${dataset}: ${inserted} observations${failures ? ` (${failures} slice(s) failed)` : ''}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        await finishRun(client, runId, 'failed', {}, (err as Error).message).catch(() => {});
        results.push({ family, dataset, releaseId: null, created: false, rows: 0, status: 'failed', error: (err as Error).message });
        log(`  ✗ ${dataset}: ${(err as Error).message}`);
      } finally {
        client.release();
      }
    }
  }
  return results;
}

export const EUROSTAT_COUNTRIES = COUNTRY_CODES;

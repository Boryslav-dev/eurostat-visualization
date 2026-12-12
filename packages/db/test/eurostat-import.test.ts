import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { ingestEurostat, migrate } from '../src/index.ts';
import { freshDb } from './helpers.ts';

const fixture = readFileSync(new URL('../../../fixtures/jsonstat/sbs_ovw_act_es_pt_i56_2024.json', import.meta.url), 'utf8');
const fakeFetch = (async () => new Response(fixture, { status: 200 })) as unknown as typeof fetch;
let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshDb('atlas_test_eurostat');
  await migrate(pool);
});
afterAll(async () => pool?.end());

describe('ingestEurostat (fixture-fed)', () => {
  it('stages sbs_ovw_act with provenance and is idempotent for an unchanged payload', async () => {
    const opts = { geos: ['ES', 'PT'], fetch: { fetchImpl: fakeFetch, retries: 0 } };
    const [first] = await ingestEurostat(pool, ['sbs'], opts);
    expect(first).toMatchObject({ dataset: 'sbs_ovw_act', status: 'succeeded', created: true });
    const r = await pool.query(
      `SELECT o.value::float8 AS v, d.code AS dataset, d.source_code AS source FROM observations o JOIN series s ON s.id=o.series_id
       JOIN datasets d ON d.id=s.dataset_id JOIN geographies g ON g.id=s.geo_id JOIN classification_members m ON m.id=s.class_member_id
       WHERE s.metric_code='sbs.gor_pc' AND g.code='ES' AND m.code='I56' AND o.period_label='2024'`,
    );
    expect(r.rows).toEqual([{ v: 10.26, dataset: 'sbs_ovw_act', source: 'eurostat' }]);
    const [second] = await ingestEurostat(pool, ['sbs'], opts);
    expect(second).toMatchObject({ created: false, status: 'skipped' });
  });

  it('a failing family is recorded and does not throw', async () => {
    const failing = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
    const [res] = await ingestEurostat(pool, ['pop'], { geos: ['ES'], fetch: { fetchImpl: failing, retries: 0 } });
    expect(res!.status).toBe('failed');
    const runs = await pool.query(`SELECT status FROM ingestion_runs WHERE request->>'family' = 'pop'`);
    expect(runs.rows[0].status).toBe('failed');
  });
});

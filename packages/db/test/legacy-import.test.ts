import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { importLegacy, migrate } from '../src/index.ts';
import { freshDb } from './helpers.ts';

const LEGACY = new URL('../../../legacy/Europe_Business_Demography_2021-2024.html', import.meta.url).pathname;
let pool: pg.Pool;

async function obsValue(metric: string, geo: string, nace: string | null, period: string, dims: object = {}) {
  const r = await pool.query(
    `SELECT o.value::float8 AS v, o.source_flags, o.quality_status FROM observations o
     JOIN series s ON s.id = o.series_id
     JOIN geographies g ON g.id = s.geo_id
     LEFT JOIN classification_members m ON m.id = s.class_member_id
     WHERE s.metric_code = $1 AND g.code = $2 AND ($3::text IS NULL OR m.code = $3) AND o.period_label = $4
       AND s.dimensions_json @> $5::jsonb`,
    [metric, geo, nace, period, JSON.stringify(dims)],
  );
  return r.rows;
}

beforeAll(async () => {
  pool = await freshDb('atlas_test_legacy');
  await migrate(pool);
});
afterAll(async () => pool?.end());

describe('importLegacy', () => {
  it('imports the snapshot once and is idempotent on re-import', async () => {
    const first = await importLegacy(pool, LEGACY);
    expect(first.created).toBe(true);
    expect(first.observations).toBeGreaterThan(450_000);
    const count1 = (await pool.query('SELECT count(*)::int AS n FROM observations')).rows[0].n;
    const second = await importLegacy(pool, LEGACY);
    expect(second.created).toBe(false);
    expect(second.observations).toBe(0);
    const count2 = (await pool.query('SELECT count(*)::int AS n FROM observations')).rows[0].n;
    expect(count2).toBe(count1);
  });

  it('keeps the acceptance margins (GOR) exactly', async () => {
    expect((await obsValue('sbs.gor_pc', 'ES', 'I56', '2024'))[0].v).toBe(10.26);
    expect((await obsValue('sbs.gor_pc', 'BE', 'C19', '2024'))[0].v).toBe(2.87);
    expect((await obsValue('sbs.gor_pc', 'PT', 'I56', '2024'))[0].v).toBe(11.84);
  });

  it('converts million-EUR legacy fields to EUR', async () => {
    expect((await obsValue('sbs.turnover', 'ES', 'I56', '2024'))[0].v).toBe(75973110000);
  });

  it('keeps demography flags as letter arrays and quality labels', async () => {
    const [row] = await obsValue('bd.active', 'ES', 'I56', '2024');
    expect(row.v).toBe(263975);
    expect(row.source_flags).toEqual(expect.arrayContaining(['e', 'p']));
    expect(row.quality_status).toBe('provisional');
  });

  it('stores survival anomalies as excluded observations, not as published values', async () => {
    const rows = await obsValue('bd.s3', 'DK', 'K', '2024');
    expect(rows).toHaveLength(1);
    expect(rows[0].v).toBe(113.27);
    expect(rows[0].quality_status).toBe('excluded');
  });

  it('imports NUTS 3 regions with population and fixed tax snapshot periods', async () => {
    expect((await obsValue('reg.active', 'AT111', 'B-S_X_O_S94', '2021'))[0].v).toBe(2079);
    expect((await obsValue('pop.region', 'AT111', null, '2021'))[0].v).toBe(37453);
    expect((await obsValue('tax.vat', 'ES', null, '2026-01'))[0].v).toBe(21);
  });
});

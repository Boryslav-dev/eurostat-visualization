import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { getActiveSnapshotId, importLegacy, migrate, publishSnapshot, rollbackSnapshot } from '../src/index.ts';
import { freshDb } from './helpers.ts';

const LEGACY = new URL('../../../legacy/Europe_Business_Demography_2021-2024.html', import.meta.url).pathname;
let pool: pg.Pool;
let snap1: string;

beforeAll(async () => {
  pool = await freshDb('atlas_test_publish');
  await migrate(pool);
  await importLegacy(pool, LEGACY);
  snap1 = (await publishSnapshot(pool)).snapshotId;
});
afterAll(async () => pool?.end());

const fact = async (geo: string, nace: string, period: string) =>
  (await pool.query(`SELECT *, margin::float8 AS m, net_rate::float8 AS nr FROM market_facts WHERE snapshot_id = $1 AND geo = $2 AND nace = $3 AND period = $4`, [snap1, geo, nace, period])).rows[0];

describe('publishSnapshot', () => {
  it('publishes one active snapshot with acceptance margins', async () => {
    expect(await getActiveSnapshotId(pool)).toBe(snap1);
    expect((await fact('ES', 'I56', '2024')).m).toBe(10.26);
    expect((await fact('BE', 'C19', '2024')).m).toBe(2.87);
    expect((await fact('PT', 'I56', '2024')).m).toBe(11.84);
    expect((await fact('ES', 'I56', '2024')).nr).toBeCloseTo(1.17776, 4);
  });

  it('records survival anomalies in quality_issues and keeps them out of facts', async () => {
    const dk = await pool.query(`SELECT raw_value FROM quality_issues WHERE snapshot_id = $1 AND geo = 'DK' AND nace = 'K' AND metric = 's3' AND period_label = '2024'`, [snap1]);
    expect(dk.rows.map((r) => r.raw_value)).toContain('113.27');
    const no = await fact('NO', 'D', '2024');
    expect(no.s3).toBeNull();
    const anyOver = await pool.query(`SELECT count(*)::int AS n FROM market_facts WHERE snapshot_id = $1 AND (s1 > 100 OR s3 > 100 OR s5 > 100)`, [snap1]);
    expect(anyOver.rows[0].n).toBe(0);
  });

  it('builds region facts and series points', async () => {
    const r = await pool.query(`SELECT count(*)::int AS n FROM region_facts WHERE snapshot_id = $1 AND country = 'ES' AND region_group = 'I' AND period = '2024'`, [snap1]);
    expect(r.rows[0].n).toBe(59);
    const p = await pool.query(`SELECT count(*)::int AS n FROM series_points WHERE snapshot_id = $1 AND kind = 'sts.monthly_index' AND geo = 'ES' AND code = 'I56'`, [snap1]);
    expect(p.rows[0].n).toBeGreaterThan(60);
  });

  it('a failing publish leaves the previous snapshot active and adds no rows', async () => {
    const before = (await pool.query(`SELECT count(*)::int AS n FROM market_facts`)).rows[0].n;
    await expect(publishSnapshot(pool, { beforeCommit: () => { throw new Error('boom'); } })).rejects.toThrow('boom');
    expect(await getActiveSnapshotId(pool)).toBe(snap1);
    expect((await pool.query(`SELECT count(*)::int AS n FROM market_facts`)).rows[0].n).toBe(before);
  });

  it('a second publish supersedes the first and rollback restores it', async () => {
    const snap2 = (await publishSnapshot(pool, { keepPrevious: true })).snapshotId;
    expect(await getActiveSnapshotId(pool)).toBe(snap2);
    expect(await rollbackSnapshot(pool)).toBe(snap1);
    expect(await getActiveSnapshotId(pool)).toBe(snap1);
  });
});

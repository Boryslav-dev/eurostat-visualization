import { afterAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { migrate } from '../src/index.ts';
import { freshDb } from './helpers.ts';

let pool: pg.Pool;
afterAll(async () => pool?.end());

describe('migrate', () => {
  it('applies all migrations once and is idempotent', async () => {
    pool = await freshDb('atlas_test_migrate');
    const first = await migrate(pool);
    expect(first.applied).toEqual(['0001_core.sql', '0002_facts.sql', '0003_read_indexes.sql']);
    const second = await migrate(pool);
    expect(second.applied).toEqual([]);
    const { rows } = await pool.query(`SELECT to_regclass('public.market_facts') AS t`);
    expect(rows[0].t).toBe('market_facts');
  });
});

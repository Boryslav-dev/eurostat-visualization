import pg from 'pg';
import { getPool } from '../src/index.ts';

const BASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://atlas:atlas@localhost:54329/atlas';

/** Drop and recreate a scratch database; returns a pool connected to it. */
export async function freshDb(name: string): Promise<pg.Pool> {
  const admin = new pg.Client({ connectionString: BASE_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(BASE_URL);
  url.pathname = `/${name}`;
  return getPool(url.toString());
}

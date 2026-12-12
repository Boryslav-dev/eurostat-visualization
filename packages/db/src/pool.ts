import pg from 'pg';

// numeric → keep as string at the driver level; callers convert with toNum() to avoid silent precision loss.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : v;
});

const pools = new Map<string, pg.Pool>();

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  return url;
}

export function getPool(url: string = databaseUrl()): pg.Pool {
  let pool = pools.get(url);
  if (!pool) {
    const needsSsl = requiresTls(url);
    pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX ?? 5),
      idleTimeoutMillis: 10_000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    const end = pool.end.bind(pool);
    pool.end = (async () => {
      pools.delete(url);
      return end();
    }) as typeof pool.end;
    pools.set(url, pool);
  }
  return pool;
}

/**
 * TLS is required for every non-local host unless explicitly disabled with sslmode=disable
 * (or PGSSLMODE=disable). Local hosts (localhost, 127.0.0.1, ::1, docker service names without dots) default to plain TCP.
 */
export function requiresTls(url: string): boolean {
  const u = new URL(url);
  const mode = u.searchParams.get('sslmode') ?? process.env.PGSSLMODE ?? null;
  if (mode === 'disable') return false;
  if (mode === 'require' || mode === 'verify-full' || mode === 'verify-ca') return true;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || !host.includes('.');
  return !local;
}

/** Convert a pg numeric (string) to a JS number; null stays null. */
export function toNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

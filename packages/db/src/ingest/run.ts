import type pg from 'pg';

type Q = Pick<pg.PoolClient, 'query'>;

export async function startRun(q: Q, kind: string, sourceCode: string | null, request: object): Promise<number> {
  const r = await q.query<{ id: number }>(
    `INSERT INTO ingestion_runs (kind, source_code, request, status) VALUES ($1,$2,$3,'running') RETURNING id`,
    [kind, sourceCode, JSON.stringify(request)],
  );
  return r.rows[0]!.id;
}

export async function finishRun(q: Q, id: number, status: 'succeeded' | 'failed' | 'skipped', counters: object, error?: string) {
  await q.query(`UPDATE ingestion_runs SET status=$2, counters=$3, error=$4, finished_at=now() WHERE id=$1`, [id, status, JSON.stringify(counters), error ?? null]);
}

/** Find or create a release for (dataset, checksum). `created=false` means this exact payload was already ingested. */
export async function ensureRelease(
  q: Q,
  datasetId: number,
  checksum: string,
  runId: number,
  providerUpdatedAt: string | null,
  meta: object = {},
): Promise<{ id: number; created: boolean }> {
  const existing = await q.query<{ id: number }>(`SELECT id FROM dataset_releases WHERE dataset_id=$1 AND checksum=$2`, [datasetId, checksum]);
  if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
  const r = await q.query<{ id: number }>(
    `INSERT INTO dataset_releases (dataset_id, checksum, provider_updated_at, run_id, status, meta) VALUES ($1,$2,$3,$4,'staged',$5) RETURNING id`,
    [datasetId, checksum, providerUpdatedAt, runId, JSON.stringify(meta)],
  );
  return { id: r.rows[0]!.id, created: true };
}

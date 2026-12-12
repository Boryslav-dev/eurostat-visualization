import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { LEGACY_SOURCE_ID, sharePct, type Quality } from '@atlas/domain';
import { ObsIndex } from './obs-index.ts';
import { FACT_COLUMNS, QUALITY_RULE_VERSION, buildFacts, type PublishIssue } from './facts.ts';
import { buildRegionFacts } from './regions.ts';
import { NATIONAL_SOURCES } from '../ingest/external-import.ts';

type Q = Pick<pg.PoolClient, 'query'>;

/** Metrics exposed as time series (charts) rather than market facts. */
export const POINT_METRICS = [
  'pop.total', 'sts.real_index', 'sts.monthly_index', 'sts.turnover_index', 'sts.quarterly_index',
  'cons.real_growth_pct', 'cons.spend_per_capita', 'proj.population', 'lab.hourly_total', 'lab.hourly_nonwage',
  'tax.cit', 'tax.cit_dividend', 'tax.vat', 'tax.oecd_wedge', 'tax.low_wage_wedge',
  'eib.demand', 'eib.skills', 'eib.energy', 'eib.digital', 'eib.labor', 'eib.business', 'eib.transport', 'eib.finance', 'eib.uncertainty',
  'dig.dii_pct', 'conc.cr4_employment', 'bd.s1', 'bd.s3', 'bd.s5',
  'pulse.registrations', 'pulse.bankruptcies', 'price.hicp', 'cost.labour_index', 'cost.electricity', 'ppp.pli', 'ppp.volume_pc', 'tour.nights', 'tour.region', 'lab.min_wage', 'jobs.vacancy_rate',
  'fc.gdp_growth', 'fc.inflation', 'fc.unemployment', 'fin.sme_loan_rate', 'sent.esi', 'sent.consumer', 'sent.sector', 'inc.disposable_pps',
];

export interface PointRow {
  kind: string;
  geo: string;
  code: string;
  period: string;
  value: number | null;
  flags: string;
  dataset: string;
  unit: string | null;
  meta: Record<string, unknown>;
}

export function pointKind(metric: string, adjustment: string | null): string {
  return adjustment && adjustment !== 'unknown' ? `${metric}:${adjustment}` : metric;
}

export function buildPoints(ix: ObsIndex): { points: PointRow[]; issues: PublishIssue[] } {
  const out = new Map<string, PointRow>();
  const issues: PublishIssue[] = [];
  const put = (r: PointRow) => out.set(`${r.kind}|${r.geo}|${r.code}|${r.period}`, r);
  for (const metric of POINT_METRICS) {
    for (const s of ix.series(metric)) {
      const kind = pointKind(metric, s.adjustment);
      const code = s.cls ?? s.dims.age ?? s.dims.code ?? '-';
      for (const [period, p] of s.points) {
        if (p.quality === 'excluded') continue;
        put({ kind, geo: s.geo, code, period, value: p.value, flags: p.flags.join(''), dataset: p.source === LEGACY_SOURCE_ID ? `${LEGACY_SOURCE_ID}/${p.dataset}` : p.dataset, unit: null, meta: {} });
      }
    }
  }
  // Import share = 100 × P7 / TS_BP for one CPA product; negative imports are not turned into a share.
  for (const s of ix.series('imp.imports')) {
    for (const [period, p] of s.points) {
      const supply = ix.get('imp.total_supply', s.geo, s.cls, period);
      let value: number | null = null;
      if (p.value !== null && p.value < 0) {
        issues.push({ geo: s.geo, nace: s.cls, metric: 'imp.share', period, raw: `${p.value}/${supply?.value ?? ''}`, reason: 'outlier', severity: 'warning', message: 'Negative imports with positive supply — share not computed' });
      } else value = sharePct(p.value, supply?.value);
      put({ kind: 'imp.share', geo: s.geo, code: s.cls ?? '-', period, value, flags: p.flags.join(''), dataset: p.source === LEGACY_SOURCE_ID ? `${LEGACY_SOURCE_ID}/${p.dataset}` : p.dataset, unit: 'percent', meta: { importsEur: p.value, totalSupplyEur: supply?.value ?? null } });
    }
  }
  return { points: [...out.values()], issues };
}

export interface PublishOptions {
  eibWave?: string;
  /** Test hook: runs inside the transaction right before COMMIT. */
  beforeCommit?: (client: pg.PoolClient) => Promise<void> | void;
  log?: (msg: string) => void;
  /** Keep derived rows of the previous snapshot (default from ATLAS_KEEP_PREVIOUS_SNAPSHOT). */
  keepPrevious?: boolean;
}

export interface PublishResult {
  snapshotId: string;
  releases: number;
  facts: number;
  regions: number;
  points: number;
  issues: number;
}

/**
 * Store provenance compactly: { "<source>/<dataset>": [columns...], "_n": {col: n}, "_period": {col: period} }.
 * Expanded back per metric by the API.
 */
export function compactSources(sources: Record<string, { dataset: string; source: string; n?: number; period?: string }>) {
  const out: Record<string, unknown> = {};
  const n: Record<string, number> = {};
  const period: Record<string, string> = {};
  for (const [col, ref] of Object.entries(sources)) {
    const key = `${ref.source}/${ref.dataset}`;
    ((out[key] ??= []) as string[]).push(col);
    if (ref.n !== undefined) n[col] = ref.n;
    if (ref.period !== undefined) period[col] = ref.period;
  }
  if (Object.keys(n).length) out._n = n;
  if (Object.keys(period).length) out._period = period;
  return out;
}

function newSnapshotId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `snap-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${randomBytes(3).toString('hex')}`;
}

export async function getActiveSnapshotId(q: Q): Promise<string | null> {
  const r = await q.query<{ id: string }>(`SELECT id FROM published_snapshots WHERE status = 'published' LIMIT 1`);
  return r.rows[0]?.id ?? null;
}

async function loadIndex(q: Q, releaseIds: number[]): Promise<ObsIndex> {
  const ix = new ObsIndex();
  const r = await q.query<{
    metric: string; geo: string; cls: string | null; adjustment: string | null; dims: Record<string, string>;
    dataset: string; source: string; period: string; value: number | null; raw: string | null; flags: string[]; quality: Quality;
  }>(
    `SELECT s.metric_code AS metric, g.code AS geo, m.code AS cls, s.adjustment, s.dimensions_json AS dims,
            d.code AS dataset, d.source_code AS source, o.period_label AS period, o.value::float8 AS value,
            o.raw_value AS raw, o.source_flags AS flags, o.quality_status AS quality
     FROM observations o
     JOIN series s ON s.id = o.series_id
     JOIN datasets d ON d.id = s.dataset_id
     JOIN geographies g ON g.id = s.geo_id
     LEFT JOIN classification_members m ON m.id = s.class_member_id
     WHERE o.release_id = ANY($1::int[])
     ORDER BY CASE WHEN d.source_code = $2 THEN 0 WHEN d.source_code = ANY($3::text[]) THEN 1 ELSE 2 END, o.release_id`,
    [releaseIds, LEGACY_SOURCE_ID, NATIONAL_SOURCES],
  );
  for (const row of r.rows) ix.add(row);
  return ix;
}

async function insertRows(q: Q, table: string, cols: { name: string; type: string }[], rows: unknown[][], chunk = 5000) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const arrays = cols.map((_, ci) => part.map((r) => r[ci]));
    const params = cols.map((c, ci) => `$${ci + 1}::${c.type}[]`).join(', ');
    const select = cols.map((c) => (c.type === 'text' && c.name.endsWith('_json') ? `${c.name}::jsonb` : c.name)).join(', ');
    const names = cols.map((c) => c.name.replace(/_json$/, '')).join(', ');
    await q.query(`INSERT INTO ${table} (${names}) SELECT ${select} FROM unnest(${params}) AS t(${cols.map((c) => c.name).join(', ')})`, arrays);
  }
}

/**
 * Build and publish a new snapshot from the latest staged/published release of every dataset.
 * Runs in one transaction under an advisory lock: on any failure the previous snapshot stays active.
 */
export async function publishSnapshot(pool: pg.Pool, opts: PublishOptions = {}): Promise<PublishResult> {
  const log = opts.log ?? (() => {});
  const client = await pool.connect();
  try {
    const rel = await client.query<{ id: number }>(
      `SELECT DISTINCT ON (r.dataset_id) r.id FROM dataset_releases r
       WHERE r.status IN ('staged', 'published') ORDER BY r.dataset_id, r.id DESC`,
    );
    const releaseIds = rel.rows.map((r) => r.id);
    if (!releaseIds.length) throw new Error('Nothing to publish: no staged or published releases');
    log(`loading observations from ${releaseIds.length} releases`);
    const ix = await loadIndex(client, releaseIds);
    const f = buildFacts(ix, opts.eibWave ? { eibWave: opts.eibWave } : {});
    const rg = buildRegionFacts(ix);
    const pt = buildPoints(ix);
    const issues = [...f.issues, ...rg.issues, ...pt.issues];
    log(`facts ${f.facts.length}, regions ${rg.facts.length}, points ${pt.points.length}, issues ${issues.length}`);

    const snapshotId = newSnapshotId();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('atlas:publish'))`);
    await client.query(`INSERT INTO published_snapshots (id, status, notes) VALUES ($1, 'building', $2)`, [snapshotId, JSON.stringify({ releases: releaseIds.length, ruleVersion: QUALITY_RULE_VERSION })]);
    await client.query(`INSERT INTO snapshot_releases (snapshot_id, release_id) SELECT $1, unnest($2::int[])`, [snapshotId, releaseIds]);

    await insertRows(
      client,
      'market_facts',
      [
        { name: 'snapshot_id', type: 'text' }, { name: 'geo', type: 'text' }, { name: 'nace', type: 'text' }, { name: 'period', type: 'text' },
        ...FACT_COLUMNS.map((c) => ({ name: c, type: 'numeric' })),
        { name: 'flags_json', type: 'text' }, { name: 'reasons_json', type: 'text' }, { name: 'sources_json', type: 'text' },
      ],
      f.facts.map((r) => [snapshotId, r.geo, r.nace, r.period, ...FACT_COLUMNS.map((c) => r[c]), JSON.stringify(r.flags), JSON.stringify(r.reasons), JSON.stringify(compactSources(r.sources))]),
    );
    const RC = ['active', 'births', 'deaths', 'net_rate', 'birth_rate', 'death_rate', 's3', 'population', 'density'] as const;
    await insertRows(
      client,
      'region_facts',
      [
        { name: 'snapshot_id', type: 'text' }, { name: 'nuts', type: 'text' }, { name: 'country', type: 'text' }, { name: 'region_group', type: 'text' }, { name: 'period', type: 'text' },
        ...RC.map((c) => ({ name: c, type: 'numeric' })),
        { name: 'flags_json', type: 'text' }, { name: 'reasons_json', type: 'text' },
      ],
      rg.facts.map((r) => [snapshotId, r.nuts, r.country, r.region_group, r.period, ...RC.map((c) => r[c]), JSON.stringify(r.flags), JSON.stringify(r.reasons)]),
    );
    await insertRows(
      client,
      'series_points',
      [
        { name: 'snapshot_id', type: 'text' }, { name: 'kind', type: 'text' }, { name: 'geo', type: 'text' }, { name: 'code', type: 'text' }, { name: 'period', type: 'text' },
        { name: 'value', type: 'numeric' }, { name: 'flags', type: 'text' }, { name: 'dataset', type: 'text' }, { name: 'unit', type: 'text' }, { name: 'meta_json', type: 'text' },
      ],
      pt.points.map((r) => [snapshotId, r.kind, r.geo, r.code, r.period, r.value, r.flags, r.dataset, r.unit, JSON.stringify(r.meta)]),
    );
    await insertRows(
      client,
      'quality_issues',
      [
        { name: 'snapshot_id', type: 'text' }, { name: 'geo', type: 'text' }, { name: 'nace', type: 'text' }, { name: 'metric', type: 'text' }, { name: 'period_label', type: 'text' },
        { name: 'raw_value', type: 'text' }, { name: 'severity', type: 'text' }, { name: 'reason_code', type: 'text' }, { name: 'rule_version', type: 'text' }, { name: 'message', type: 'text' },
      ],
      issues.map((i) => [snapshotId, i.geo, i.nace, i.metric, i.period, i.raw, i.severity, i.reason, QUALITY_RULE_VERSION, i.message]),
    );

    await opts.beforeCommit?.(client);
    await client.query(`UPDATE published_snapshots SET status = 'superseded' WHERE status = 'published'`);
    await client.query(`UPDATE published_snapshots SET status = 'published' WHERE id = $1`, [snapshotId]);
    await client.query(`UPDATE dataset_releases SET status = 'published' WHERE id = ANY($1::int[]) AND status = 'staged'`, [releaseIds]);
    // Retention: derived rows for the active snapshot only, plus the most recent superseded one when
    // ATLAS_KEEP_PREVIOUS_SNAPSHOT=true (instant data rollback at the cost of ~2× storage).
    const keepPrev = (opts.keepPrevious ?? process.env.ATLAS_KEEP_PREVIOUS_SNAPSHOT === 'true') ? 1 : 0;
    await client.query(
      `WITH keep AS (SELECT id FROM published_snapshots WHERE status = 'superseded' ORDER BY created_at DESC LIMIT ${keepPrev}),
            old AS (SELECT id FROM published_snapshots WHERE status = 'superseded' AND id NOT IN (SELECT id FROM keep))
       , d1 AS (DELETE FROM market_facts WHERE snapshot_id IN (SELECT id FROM old))
       , d2 AS (DELETE FROM region_facts WHERE snapshot_id IN (SELECT id FROM old))
       DELETE FROM series_points WHERE snapshot_id IN (SELECT id FROM old)`,
    );
    await client.query('COMMIT');
    return { snapshotId, releases: releaseIds.length, facts: f.facts.length, regions: rg.facts.length, points: pt.points.length, issues: issues.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Re-activate the most recent superseded snapshot (rollback of data, not code). */
export async function rollbackSnapshot(pool: pg.Pool): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prev = await client.query<{ id: string }>(`SELECT id FROM published_snapshots WHERE status = 'superseded' AND EXISTS (SELECT 1 FROM market_facts WHERE snapshot_id = published_snapshots.id) ORDER BY created_at DESC LIMIT 1`);
    const id = prev.rows[0]?.id;
    if (!id) throw new Error('No previous snapshot with retained facts');
    await client.query(`UPDATE published_snapshots SET status = 'failed', notes = notes || '{"rolledBack":true}' WHERE status = 'published'`);
    await client.query(`UPDATE published_snapshots SET status = 'published' WHERE id = $1`, [id]);
    await client.query('COMMIT');
    return id;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

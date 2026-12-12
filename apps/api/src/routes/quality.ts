import { createRoute, z } from '@hono/zod-openapi';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { METRICS, METRIC_KEYS } from '../metrics.ts';
import { badRequest } from '../problem.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, SnapshotLoose } from '../schemas.ts';

const qs = (name: string, description: string) => z.string().optional().openapi({ param: { name, in: 'query' }, description });
const REASON = /^[a-z_]{1,32}$/;

export function qualityRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/quality',
      tags: ['Данные'],
      summary: 'Журнал качества: проблемы снимка, запуски загрузки, релизы источников, покрытие метрик',
      request: {
        query: z.object({
          reason: qs('reason', 'Код причины (outlier, quarantine, break, …)'),
          geo: qs('geo', 'Страна'),
          period: qs('period', 'Период для покрытия (по умолчанию 2024)'),
          page: qs('page', 'Страница с 0'),
          pageSize: qs('pageSize', 'Размер страницы'),
        }),
      },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      if (q.reason && !REASON.test(q.reason)) throw badRequest('invalid_reason', 'Некорректный код причины', { field: 'reason' });
      const geo = q.geo ? q.geo.toUpperCase().slice(0, 24) : null;
      const page = Math.max(0, Number.parseInt(q.page ?? '0', 10) || 0);
      const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(q.pageSize ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE));
      const period = q.period ?? '2024';
      if (!/^(\d{4}|avg)$/.test(period)) throw badRequest('invalid_period', 'Некорректный период', { field: 'period' });
      const where = `(qi.snapshot_id = $1 OR qi.snapshot_id IS NULL) AND ($2::text IS NULL OR qi.reason_code = $2) AND ($3::text IS NULL OR qi.geo = $3)`;
      const coverageSql = METRIC_KEYS.map((k) => `count(${METRICS[k]!.col})::int AS "${k}"`).join(', ');
      const [issues, total, reasons, runs, releases, snapshots, coverage] = await Promise.all([
        pool.query(
          `SELECT qi.id, qi.geo, qi.nace, qi.metric, qi.period_label AS period, qi.raw_value AS "rawValue", qi.severity, qi.reason_code AS reason,
                  qi.rule_version AS "ruleVersion", qi.message, qi.created_at AS "createdAt", d.code AS dataset
           FROM quality_issues qi LEFT JOIN dataset_releases dr ON dr.id = qi.release_id LEFT JOIN datasets d ON d.id = dr.dataset_id
           WHERE ${where} ORDER BY (qi.severity = 'error') DESC, (qi.severity = 'warning') DESC, qi.geo NULLS LAST, qi.id LIMIT $4 OFFSET $5`,
          [cat.snapshotId, q.reason ?? null, geo, pageSize, page * pageSize],
        ),
        pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM quality_issues qi WHERE ${where}`, [cat.snapshotId, q.reason ?? null, geo]),
        pool.query<{ reason: string; severity: string; n: number }>(
          `SELECT reason_code AS reason, severity, count(*)::int AS n FROM quality_issues WHERE snapshot_id = $1 OR snapshot_id IS NULL GROUP BY 1, 2 ORDER BY 3 DESC`,
          [cat.snapshotId],
        ),
        pool.query(
          `SELECT id, kind, source_code AS source, status, counters, left(error, 300) AS error, started_at AS "startedAt", finished_at AS "finishedAt"
           FROM ingestion_runs ORDER BY id DESC LIMIT 25`,
        ),
        pool.query(
          `SELECT DISTINCT ON (d.id) s.code AS source, d.code AS dataset, d.label, d.methodology_url AS "methodologyUrl", dr.fetched_at AS "fetchedAt",
                  dr.provider_updated_at AS "providerUpdatedAt", dr.row_count AS "rowCount", dr.status, left(dr.checksum, 12) AS checksum
           FROM datasets d JOIN sources s ON s.code = d.source_code JOIN dataset_releases dr ON dr.dataset_id = d.id
           ORDER BY d.id, dr.fetched_at DESC`,
        ),
        pool.query(`SELECT id, created_at AS "createdAt", status, notes FROM published_snapshots ORDER BY created_at DESC LIMIT 10`),
        pool.query<Record<string, number>>(`SELECT count(*)::int AS rows, ${coverageSql} FROM market_facts WHERE snapshot_id = $1 AND period = $2`, [cat.snapshotId, period]),
      ]);
      const cov = coverage.rows[0] ?? { rows: 0 };
      const rows = cov.rows ?? 0;
      return c.json(
        {
          snapshotId: cat.snapshotId,
          snapshotCreatedAt: cat.createdAt,
          issues: { rows: issues.rows, total: total.rows[0]!.n, page, pageSize },
          reasons: reasons.rows,
          runs: runs.rows,
          releases: releases.rows.sort((a, b) => String(a.source + a.dataset).localeCompare(String(b.source + b.dataset))),
          snapshots: snapshots.rows,
          coverage: {
            period,
            rows,
            metrics: METRIC_KEYS.map((k) => ({ key: k, label: METRICS[k]!.label, withValue: cov[k] ?? 0, pct: rows ? (100 * (cov[k] ?? 0)) / rows : 0 })),
          },
        },
        200,
      );
    },
  );
  return r;
}

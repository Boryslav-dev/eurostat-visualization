import { createRoute } from '@hono/zod-openapi';
import {
  DEFAULT_MIN_INDEX_COVERAGE_PCT,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SCOPE,
  INDEX_METHODOLOGY_VERSION,
  MAX_COMPARE_COUNTRIES,
  MAX_PAGE_SIZE,
  MIN_INDEX_PEERS_PER_METRIC,
  MODEL_DEFAULTS,
  PERIODS,
  REGION_GROUPS,
  SCORE_COMPONENTS,
} from '@atlas/domain';
import type pg from 'pg';
import { getCatalog } from '../context.ts';
import { METRICS, METRIC_KEYS } from '../metrics.ts';
import { POINT_KINDS } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, SnapshotLoose } from '../schemas.ts';
import { regionalGroupFor } from '../scope.ts';

interface PeriodInfo {
  latest: Record<string, string | null>;
  factPeriods: Record<string, string[]>;
  sts: { from: string | null; to: string | null };
  eibWaves: string[];
  tax: Record<string, string | null>;
}

const periodCache = new Map<string, PeriodInfo>();

async function periodInfo(pool: pg.Pool, snap: string): Promise<PeriodInfo> {
  const hit = periodCache.get(snap);
  if (hit) return hit;
  const latestSql = METRIC_KEYS.map((k) => `max(period) FILTER (WHERE ${METRICS[k]!.col} IS NOT NULL AND period <> 'avg') AS "${k}"`).join(', ');
  const listSql = METRIC_KEYS.map((k) => `array_agg(DISTINCT period) FILTER (WHERE ${METRICS[k]!.col} IS NOT NULL) AS "${k}"`).join(', ');
  const [latest, lists, sts, eib, tax] = await Promise.all([
    pool.query<Record<string, string | null>>(`SELECT ${latestSql} FROM market_facts WHERE snapshot_id = $1`, [snap]),
    pool.query<Record<string, string[] | null>>(`SELECT ${listSql} FROM market_facts WHERE snapshot_id = $1`, [snap]),
    pool.query<{ from: string | null; to: string | null }>(
      `SELECT min(period) AS from, max(period) AS to FROM series_points WHERE snapshot_id = $1 AND kind LIKE 'sts.monthly_index%' AND value IS NOT NULL`,
      [snap],
    ),
    pool.query<{ period: string }>(`SELECT DISTINCT period FROM series_points WHERE snapshot_id = $1 AND kind = 'eib.business' ORDER BY period`, [snap]),
    pool.query<{ kind: string; period: string }>(
      `SELECT kind, max(period) AS period FROM series_points WHERE snapshot_id = $1 AND kind LIKE 'tax.%' AND value IS NOT NULL GROUP BY kind`,
      [snap],
    ),
  ]);
  const info: PeriodInfo = {
    latest: latest.rows[0] ?? {},
    factPeriods: Object.fromEntries(Object.entries(lists.rows[0] ?? {}).map(([k, v]) => [k, (v ?? []).sort()])),
    sts: sts.rows[0] ?? { from: null, to: null },
    eibWaves: eib.rows.map((r) => r.period),
    tax: Object.fromEntries(tax.rows.map((r) => [r.kind, r.period])),
  };
  periodCache.clear();
  periodCache.set(snap, info);
  return info;
}

export function metaRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({ method: 'get', path: '/meta', tags: ['Справочники'], summary: 'Каталоги, периоды, источники и настройки по умолчанию', responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const cat = await getCatalog(pool);
      const [periods, sources] = await Promise.all([
        periodInfo(pool, cat.snapshotId),
        pool.query<{ code: string; name: string; website: string | null; access_mode: string; license_note: string | null }>(
          `SELECT code, name, website, access_mode, license_note FROM sources ORDER BY code`,
        ),
      ]);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          snapshotCreatedAt: cat.createdAt,
          countries: [...cat.countries.values()].map((g) => ({ code: g.code, nameRu: g.nameRu ?? g.nameOriginal ?? g.code, kind: g.kind })),
          nace: [...cat.nace.values()].map((n) => ({
            code: n.code,
            nameRu: n.nameRu ?? n.nameOriginal ?? n.code,
            parent: n.parent,
            isAggregate: n.isAggregate,
            isRegionGroup: (REGION_GROUPS as readonly string[]).includes(n.code),
            regionGroup: regionalGroupFor(n.code).group,
          })),
          coicop: cat.coicop,
          regionGroups: cat.regionGroups,
          periods: {
            all: PERIODS,
            demography: periods.factPeriods.active ?? [],
            sbs: periods.factPeriods.margin ?? [],
            survival: periods.factPeriods.s3 ?? [],
            growth: periods.factPeriods.realGrowth ?? [],
            stsMonthly: periods.sts,
            eib: periods.eibWaves,
            tax: periods.tax,
          },
          latestAvailablePeriod: periods.latest,
          metrics: METRIC_KEYS.map((k) => {
            const { col: _col, ...def } = METRICS[k]!;
            return { key: k, ...def };
          }),
          series: Object.entries(POINT_KINDS).map(([kind, d]) => ({ kind, ...d })),
          sources: sources.rows.map((s) => ({ code: s.code, name: s.name, website: s.website, accessMode: s.access_mode, licenseNote: s.license_note })),
          defaults: DEFAULT_SCOPE,
          constants: {
            MAX_COMPARE_COUNTRIES,
            SCORE_COMPONENTS,
            MODEL_DEFAULTS,
            DEFAULT_MIN_INDEX_COVERAGE_PCT,
            MIN_INDEX_PEERS_PER_METRIC,
            DEFAULT_PAGE_SIZE,
            MAX_PAGE_SIZE,
            INDEX_METHODOLOGY_VERSION,
          },
        },
        200,
      );
    },
  );
  return r;
}

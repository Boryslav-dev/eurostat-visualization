import { createRoute, z } from '@hono/zod-openapi';
import {
  computeIndex,
  DEFAULT_MIN_INDEX_COVERAGE_PCT,
  DEFAULT_PAGE_SIZE,
  EU_AGGREGATE,
  INDEX_METHODOLOGY_VERSION,
  REGION_GROUPS,
  SCORE_COMPONENTS,
  type ScoreKey,
} from '@atlas/domain';
import { toNum } from '@atlas/db';
import { getCatalog } from '../context.ts';
import { marketRow, METRIC_KEYS, type FactRow } from '../metrics.ts';
import { badRequest } from '../problem.ts';
import { factsForPeriod } from '../repo/facts.ts';
import { newRouter, type Deps } from '../router.ts';
import { riskSectorsAll } from './insights.ts';
import { jsonOk, SnapshotLoose } from '../schemas.ts';
import { parseGeo, parseNace, parsePeriod } from '../scope.ts';

const SCORE_KEYS = SCORE_COMPONENTS.map((s) => s.key) as ScoreKey[];
const ROW_METRICS = [...new Set([...SCORE_KEYS, 'relDensity', 'active', 'turnover', 'avgTurn'])];

/** All-countries mode returns country × industry rows, so the page may be larger than the catalogue default. */
const MAX_SEARCH_PAGE = 500;

const Filters = z
  .object({
    minMargin: z.number().finite().optional(),
    minS3: z.number().finite().optional(),
    minRealGrowth: z.number().finite().optional(),
    maxDensity: z.number().finite().optional(),
    minTurnPc: z.number().finite().optional(),
    positiveNet: z.boolean().optional(),
    densityBelowEu: z.boolean().optional(),
  })
  .strict();

const Body = z
  .object({
    geo: z.string().max(24).optional(),
    allGeos: z.boolean().optional().openapi({ description: 'Все страны каталога: строки «страна × отрасль» с тем же индексом (перцентили к одному пулу стран)' }),
    period: z.string().max(9).optional(),
    nace: z.string().max(24).optional().openapi({ description: 'Только эта отрасль (с allGeos — рейтинг стран для одной отрасли)' }),
    weights: z.partialRecord(z.enum(SCORE_KEYS as [ScoreKey, ...ScoreKey[]]), z.number().finite().min(0).max(100)).optional(),
    minCoveragePct: z.number().finite().min(0).max(100).optional(),
    strict: z.boolean().optional().openapi({ description: 'Скрыть отрасли без индекса (покрытие ниже порога)' }),
    filters: Filters.optional(),
    sort: z.enum(['score', 'coverage', 'risk', 'nace', 'geo', ...METRIC_KEYS] as [string, ...string[]]).optional(),
    dir: z.enum(['asc', 'desc']).optional(),
    page: z.number().int().min(0).max(10_000).optional(),
    pageSize: z.number().int().min(1).max(MAX_SEARCH_PAGE).optional(),
  })
  .openapi('OpportunitySearch');

type FilterSpec = z.infer<typeof Filters>;

/** Filters treat null as "unknown", never as 0: a set filter excludes rows whose value is missing. */
export function passesFilters(row: FactRow, f: FilterSpec): boolean {
  const v = (k: string) => toNum(row[k]);
  const min = (k: string, t: number | undefined) => t === undefined || (v(k) !== null && v(k)! >= t);
  const max = (k: string, t: number | undefined) => t === undefined || (v(k) !== null && v(k)! <= t);
  if (!min('margin', f.minMargin) || !min('s3', f.minS3) || !min('realGrowth', f.minRealGrowth) || !max('density', f.maxDensity) || !min('turnPc', f.minTurnPc)) return false;
  if (f.positiveNet && !(v('netRate') !== null && v('netRate')! > 0)) return false;
  if (f.densityBelowEu && !(v('relDensity') !== null && v('relDensity')! < 100)) return false;
  return true;
}

export function opportunityRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'post',
      path: '/opportunities/search',
      tags: ['Поиск ниш'],
      summary: 'Индекс возможностей по отраслям страны: перцентили к пулу стран каталога (без ЕС-27)',
      request: { body: { content: { 'application/json': { schema: Body } }, required: true } },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const b = c.req.valid('json');
      const cat = await getCatalog(pool);
      const all = !!b.allGeos;
      const geo = all ? EU_AGGREGATE : parseGeo(b.geo, cat);
      if (!all && geo === EU_AGGREGATE) throw badRequest('unsupported_geo', 'Индекс считается для стран, не для агрегата ЕС-27', { field: 'geo' });
      const period = parsePeriod(b.period);
      const weights = Object.fromEntries(SCORE_COMPONENTS.map((s) => [s.key, b.weights?.[s.key] ?? s.weight])) as Record<ScoreKey, number>;
      const minCoveragePct = b.minCoveragePct ?? DEFAULT_MIN_INDEX_COVERAGE_PCT;

      const facts = await factsForPeriod(pool, cat.snapshotId, period);
      // Peer pool: every catalogue country (EU aggregate excluded) with facts for the same nace+period, built before filters.
      const byNace = new Map<string, FactRow[]>();
      const poolGeos = new Set<string>();
      for (const f of facts) {
        if (f.geo === EU_AGGREGATE || !cat.countries.has(f.geo)) continue;
        poolGeos.add(f.geo);
        const list = byNace.get(f.nace) ?? [];
        list.push(f);
        byNace.set(f.nace, list);
      }
      const isGroup = (n: string) => (REGION_GROUPS as readonly string[]).includes(n);
      const only = b.nace ? parseNace(b.nace, cat) : null;
      let rows = [];
      for (const [nace, list] of byNace) {
        const info = cat.nace.get(nace);
        if (only ? nace !== only : !info || info.isAggregate || isGroup(nace)) continue;
        if (!info) continue;
        const peers: Partial<Record<ScoreKey, number[]>> = {};
        for (const k of SCORE_KEYS) peers[k] = list.map((f) => toNum(f[k])).filter((x): x is number => x !== null && Number.isFinite(x));
        for (const own of all ? list : list.filter((f) => f.geo === geo)) {
          const components: Partial<Record<ScoreKey, number | null>> = {};
          for (const k of SCORE_KEYS) components[k] = toNum(own[k]);
          const idx = computeIndex({ components, peers, weights, minCoveragePct });
          rows.push({ own, geo: own.geo, nace, nameRu: info.nameRu ?? info.nameOriginal ?? nace, ...idx });
        }
      }
      const filters = b.filters ?? {};
      rows = rows.filter((x) => passesFilters(x.own, filters) && (!b.strict || x.score !== null));
      const sort = b.sort ?? 'score';
      const dir = b.dir === 'asc' ? 1 : -1;
      // Risk is not part of the facts row: score it per industry only when the user sorts by it.
      // In all-countries mode the client cannot fetch risk per country, so it always travels with the rows.
      const risk = sort === 'risk' || all ? await riskSectorsAll(pool, cat.snapshotId, period, all ? undefined : geo) : null;
      const riskBy = risk ? new Map(risk.map((r) => [`${r.geo}|${r.nace}`, r])) : null;
      const key = (x: (typeof rows)[number]): number | null =>
        sort === 'score' ? x.score : sort === 'coverage' ? x.coverage : sort === 'risk' ? (riskBy!.get(`${x.geo}|${x.nace}`)?.score ?? null) : toNum(x.own[sort]);
      const tie = (a: (typeof rows)[number], z2: (typeof rows)[number]) => a.nace.localeCompare(z2.nace, undefined, { numeric: true }) || a.geo.localeCompare(z2.geo);
      if (sort === 'nace') rows.sort((a, z2) => tie(a, z2) * dir);
      else if (sort === 'geo') rows.sort((a, z2) => (a.geo.localeCompare(z2.geo) || a.nace.localeCompare(z2.nace, undefined, { numeric: true })) * dir);
      else rows.sort((a, z2) => {
        const va = key(a);
        const vb = key(z2);
        if (va === null && vb === null) return tie(a, z2);
        if (va === null) return 1;
        if (vb === null) return -1;
        return va === vb ? tie(a, z2) : (va - vb) * dir;
      });
      const pageSize = b.pageSize ?? DEFAULT_PAGE_SIZE;
      const page = b.page ?? 0;
      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          period,
          total: rows.length,
          page,
          pageSize,
          allGeos: all,
          rows: rows.slice(page * pageSize, page * pageSize + pageSize).map((x) => ({
            geo: x.geo,
            nace: x.nace,
            nameRu: x.nameRu,
            score: x.score,
            coverage: x.coverage,
            breakdown: x.breakdown,
            metrics: marketRow(x.own, ROW_METRICS).metrics,
            ...(all ? { risk: riskBy!.get(`${x.geo}|${x.nace}`) ?? null } : {}),
          })),
          peersPool: { size: poolGeos.size, geos: [...poolGeos].sort(), excludesEu: true },
          weights,
          minCoveragePct,
          methodologyVersion: INDEX_METHODOLOGY_VERSION,
        },
        200,
      );
    },
  );
  return r;
}

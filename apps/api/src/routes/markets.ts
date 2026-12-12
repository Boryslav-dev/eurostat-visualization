import { createRoute, z } from '@hono/zod-openapi';
import { DEFAULT_PAGE_SIZE, EU_AGGREGATE, MAX_PAGE_SIZE } from '@atlas/domain';
import type pg from 'pg';
import { getCatalog, type Catalog } from '../context.ts';
import { METRIC_KEYS, marketRow } from '../metrics.ts';
import { badRequest } from '../problem.ts';
import { emptyFact, factsFor, factsPage, sortColumn } from '../repo/facts.ts';
import { kindCandidates, loadPoints, pickSeries, adjustmentOf, toPoint } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { CompareQuery, jsonOk, MarketRowSchema, ScopeQuery } from '../schemas.ts';
import { parseGeo, parseNace, parsePeriod, parseScope } from '../scope.ts';

export interface CompareRequest {
  mode: 'country' | 'sector';
  geo: string;
  nace: string;
  period: string;
  sort: string;
  dir: 'asc' | 'desc';
  limit: number;
  offset: number;
  metrics: string[];
}

const encodeCursor = (snap: string, offset: number) => Buffer.from(JSON.stringify({ s: snap, o: offset })).toString('base64url');

function decodeCursor(raw: string | undefined, snap: string): number {
  if (!raw) return 0;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { s?: unknown; o?: unknown };
    if (typeof v.o !== 'number' || !Number.isInteger(v.o) || v.o < 0) throw new Error('bad');
    if (v.s !== snap) throw badRequest('stale_cursor', 'Данные обновились — начните список заново');
    return v.o;
  } catch (e) {
    if (e instanceof Error && 'status' in e) throw e;
    throw badRequest('invalid_cursor', 'Некорректный курсор');
  }
}

export function parseMetricList(raw: string | undefined): string[] {
  if (!raw) return METRIC_KEYS;
  const list = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
  const unknown = list.filter((k) => !METRIC_KEYS.includes(k));
  if (unknown.length) throw badRequest('unknown_metric', `Неизвестные метрики: ${unknown.join(', ')}`, { field: 'metrics', codes: unknown });
  return list;
}

export function parseCompareRequest(q: z.infer<typeof CompareQuery>, cat: Catalog, maxLimit = MAX_PAGE_SIZE): CompareRequest {
  const mode = q.mode ?? 'country';
  const sort = q.sort ?? 'netRate';
  if (!sortColumn(sort)) throw badRequest('invalid_sort', `Сортировка возможна по: geo, nace, ${METRIC_KEYS.join(', ')}`, { field: 'sort' });
  const limitN = q.limit === undefined ? DEFAULT_PAGE_SIZE : Number(q.limit);
  if (!Number.isInteger(limitN) || limitN < 1) throw badRequest('invalid_limit', 'limit должен быть целым ≥ 1', { field: 'limit' });
  return {
    mode,
    geo: parseGeo(q.geo, cat),
    nace: parseNace(q.nace, cat),
    period: parsePeriod(q.period),
    sort,
    dir: q.dir ?? 'desc',
    limit: Math.min(limitN, maxLimit),
    offset: decodeCursor(q.cursor, cat.snapshotId),
    metrics: parseMetricList(q.metrics),
  };
}

export async function runCompare(pool: pg.Pool, cat: Catalog, req: CompareRequest) {
  const naceAllow = req.mode === 'sector' ? [...cat.nace.keys()] : undefined;
  const { rows, total } = await factsPage(pool, cat.snapshotId, req, naceAllow);
  const next = req.offset + rows.length;
  return {
    snapshotId: cat.snapshotId,
    mode: req.mode,
    sort: req.sort,
    dir: req.dir,
    rows: rows.map((r) => marketRow(r, req.metrics)),
    total,
    nextCursor: next < total ? encodeCursor(cat.snapshotId, next) : null,
  };
}

export function marketsRoutes({ pool }: Deps) {
  const r = newRouter();

  r.openapi(
    createRoute({
      method: 'get',
      path: '/markets/summary',
      tags: ['Рынки'],
      summary: 'Сводка рынка: основная страна, сравнение, ЕС-27 и индекс объёма',
      request: { query: ScopeQuery },
      responses: jsonOk(
        z.looseObject({ snapshotId: z.string(), primary: MarketRowSchema, compare: z.array(MarketRowSchema), eu: MarketRowSchema.nullable() }),
      ),
    }),
    async (c) => {
      const cat = await getCatalog(pool);
      const scope = parseScope(c.req.valid('query'), cat);
      const others = scope.compare.filter((g) => g !== scope.geo);
      const geos = [...new Set([scope.geo, ...others, EU_AGGREGATE])];
      const facts = await factsFor(pool, cat.snapshotId, geos, scope.nace, scope.period);
      const row = (g: string) => marketRow(facts.get(g) ?? emptyFact(g, scope.nace, scope.period));
      const pts = await loadPoints(pool, cat.snapshotId, { kinds: kindCandidates('sts.real_index', null, ['CA', '', 'NSA']), geos, codes: [scope.nace] });
      const realIndex = geos.map((g) => {
        const s = pickSeries(pts, g, scope.nace, kindCandidates('sts.real_index', null, ['CA', '', 'NSA']));
        return { geo: g, adjustment: adjustmentOf(s.kind), dataset: s.points[0]?.dataset ?? null, points: s.points.map(toPoint) };
      });
      return c.json(
        {
          snapshotId: cat.snapshotId,
          scope,
          primary: row(scope.geo),
          compare: others.map(row),
          eu: scope.geo === EU_AGGREGATE ? null : row(EU_AGGREGATE),
          realIndex,
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({
      method: 'get',
      path: '/markets/compare',
      tags: ['Рынки'],
      summary: 'Рейтинг стран (по отрасли) или отраслей (по стране) с курсорной пагинацией',
      request: { query: CompareQuery },
      responses: jsonOk(z.looseObject({ snapshotId: z.string(), rows: z.array(MarketRowSchema), total: z.number(), nextCursor: z.string().nullable() })),
    }),
    async (c) => {
      const cat = await getCatalog(pool);
      return c.json(await runCompare(pool, cat, parseCompareRequest(c.req.valid('query'), cat)), 200);
    },
  );

  return r;
}

import { createRoute, z } from '@hono/zod-openapi';
import { DEFAULT_SCOPE, SEASONALITY_DEFAULT_YEARS, seasonality } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { badRequest } from '../problem.ts';
import { adjustmentOf, kindCandidates, loadPoints, pickSeries, toPoint, type PointRec } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, ScopeQuery, SnapshotLoose } from '../schemas.ts';
import { comparisonGeos, parseCompare, parseGeo, parseNace } from '../scope.ts';

const TREND_PREF = ['SCA', '', 'NSA'] as const;
/** Seasonality must come from unadjusted data; legacy monthly series are unspecified (treated as NSA, labelled). */
const SEASON_PREF = ['NSA', ''] as const;

const series = (recs: PointRec[], geo: string, code: string, cands: string[]) => {
  const s = pickSeries(recs, geo, code, cands);
  return { geo, adjustment: adjustmentOf(s.kind), dataset: s.points[0]?.dataset ?? null, points: s.points.map(toPoint) };
};

export function demandRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/demand',
      tags: ['Среда'],
      summary: 'Спрос и динамика: месячные/годовые индексы STS, сезонность, потребление COICOP, импорт, прогноз населения',
      request: {
        query: ScopeQuery.extend({
          coicop: z.string().optional().openapi({ param: { name: 'coicop', in: 'query' }, example: 'CP11' }),
          from: z.string().optional().openapi({ param: { name: 'from', in: 'query' }, description: 'Начало месячного ряда YYYY-MM' }),
        }),
      },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const compare = parseCompare(q.compare, cat);
      const coicop = (q.coicop ?? DEFAULT_SCOPE.coicop).toUpperCase();
      if (!cat.coicop.some((x) => x.code === coicop)) throw badRequest('unknown_code', `Неизвестный код COICOP: ${coicop}`, { field: 'coicop' });
      if (q.from && !/^\d{4}-\d{2}$/.test(q.from)) throw badRequest('invalid_period', 'from: формат YYYY-MM', { field: 'from' });
      const geos = comparisonGeos({ geo, compare });
      const cpa = /^[A-Z]\d{2}/.test(nace) ? nace.slice(0, 3) : null;

      const monthlyKinds = [...new Set([...kindCandidates('sts.monthly_index', null, TREND_PREF), ...kindCandidates('sts.monthly_index', null, SEASON_PREF)])];
      const annualKinds = kindCandidates('sts.real_index', null, ['CA', '', 'NSA']);
      const [monthly, annual, cons, proj, imports] = await Promise.all([
        loadPoints(pool, cat.snapshotId, { kinds: monthlyKinds, geos, codes: [nace], from: q.from ?? null }),
        loadPoints(pool, cat.snapshotId, { kinds: annualKinds, geos, codes: [nace] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['cons.real_growth_pct', 'cons.spend_per_capita'], geos, codes: [coicop, 'TOTAL'] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['proj.population'], geos: [geo], codes: ['TOTAL', 'Y15-64', 'Y_GE65'] }),
        cpa ? loadPoints(pool, cat.snapshotId, { kinds: ['imp.share'], geos, codes: [cpa] }) : Promise.resolve([] as PointRec[]),
      ]);

      const seasonal = geos.map((g) => {
        const s = pickSeries(monthly, g, nace, kindCandidates('sts.monthly_index', null, SEASON_PREF));
        const byPeriod = Object.fromEntries(s.points.map((p) => [p.period, p.value]));
        return { geo: g, adjustment: adjustmentOf(s.kind), years: SEASONALITY_DEFAULT_YEARS, months: seasonality(byPeriod, SEASONALITY_DEFAULT_YEARS) };
      });

      const share = geos.map((g) => {
        const part = cons.filter((p) => p.kind === 'cons.spend_per_capita' && p.geo === g && p.code === coicop);
        const total = new Map(cons.filter((p) => p.kind === 'cons.spend_per_capita' && p.geo === g && p.code === 'TOTAL').map((p) => [p.period, p.value]));
        return {
          geo: g,
          points: part.map((p) => {
            const t = total.get(p.period);
            return { period: p.period, value: p.value !== null && t ? (100 * p.value) / t : null, flags: [] as string[] };
          }),
        };
      });

      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          nace,
          coicop,
          geos,
          sts: {
            monthly: geos.map((g) => series(monthly, g, nace, kindCandidates('sts.monthly_index', null, TREND_PREF))),
            annual: geos.map((g) => series(annual, g, nace, annualKinds)),
            seasonality: seasonal,
            base: '2021=100',
          },
          consumption: {
            growth: geos.map((g) => series(cons, g, coicop, ['cons.real_growth_pct'])),
            perCapita: geos.map((g) => series(cons, g, coicop, ['cons.spend_per_capita'])),
            share,
          },
          imports: cpa ? { cpa, rows: geos.map((g) => ({ ...series(imports, g, cpa, ['imp.share']), meta: imports.find((p) => p.geo === g)?.meta ?? null })) } : null,
          projection: ['TOTAL', 'Y15-64', 'Y_GE65'].map((code) => ({ code, ...series(proj, geo, code, ['proj.population']) })),
        },
        200,
      );
    },
  );
  return r;
}

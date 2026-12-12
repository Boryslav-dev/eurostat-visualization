import { createRoute, z } from '@hono/zod-openapi';
import { avgMonthlyTurnover, benchmarkProfit, scenario, type ScenarioParams } from '@atlas/domain';
import { toNum } from '@atlas/db';
import { getCatalog } from '../context.ts';
import { marketRow } from '../metrics.ts';
import { emptyFact, factsFor } from '../repo/facts.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, ScenarioParamsSchema, SnapshotLoose } from '../schemas.ts';
import { comparisonGeos, parseCompare, parseGeo, parseNace, parsePeriod } from '../scope.ts';

const Body = z
  .object({
    scope: z.object({
      geo: z.string().max(24).optional(),
      nace: z.string().max(24).optional(),
      period: z.string().max(9).optional(),
      compare: z.array(z.string().max(24)).max(20).optional(),
    }),
    params: ScenarioParamsSchema,
  })
  .openapi('ModelCalculate');

const CURVE_POINTS = 41;

/** Volumes for the profit curve: 0 … max(2×volume, 1.5×break-even, 10), evenly spaced. */
export function curveVolumes(p: ScenarioParams, breakEven: number | null): number[] {
  const top = Math.max(10, 2 * p.volume, breakEven !== null ? Math.ceil(1.5 * breakEven) : 0);
  const step = top / (CURVE_POINTS - 1);
  return Array.from({ length: CURVE_POINTS }, (_, i) => Math.round(i * step * 100) / 100);
}

export function modelRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'post',
      path: '/models/calculate',
      tags: ['Проект'],
      summary: 'Экономика проекта: точка безубыточности, кривая прибыли и статистические ориентиры отрасли',
      request: { body: { content: { 'application/json': { schema: Body } }, required: true } },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const { scope: s, params } = c.req.valid('json');
      const cat = await getCatalog(pool);
      const geo = parseGeo(s.geo, cat);
      const nace = parseNace(s.nace, cat);
      const period = parsePeriod(s.period);
      const compare = parseCompare(s.compare ? s.compare.join(',') : '', cat).filter((g) => g !== geo);
      const res = scenario(params);
      const { profitAt, ...result } = res;
      const qs = curveVolumes(params, res.breakEven);
      const geos = comparisonGeos({ geo, compare });
      const facts = await factsFor(pool, cat.snapshotId, geos, nace, period);
      const perYear = (t: number | null, n: number) => (t === null ? null : t / n);
      // Range turnover is a multi-year sum; the per-firm monthly benchmark needs one year's turnover.
      const m = /^(\d{4})-(\d{4})$/.exec(period);
      const years = m ? Number(m[2]) - Number(m[1]) + 1 : 1;
      const benchmarks = geos.map((g) => {
        const f = facts.get(g) ?? emptyFact(g, nace, period);
        const row = marketRow(f, ['margin', 'turnover', 'sbsEnterprises', 'avgTurn']);
        const margin = row.metrics.margin!;
        return {
          geo: g,
          margin,
          profitAtVolume: benchmarkProfit(params.volume, params.price, margin.value),
          avgMonthlyTurnover: avgMonthlyTurnover(perYear(toNum(f.turnover), years), toNum(f.sbsEnterprises)),
          curve: qs.map((q) => ({ q, profit: benchmarkProfit(q, params.price, margin.value) })),
        };
      });
      return c.json(
        {
          snapshotId: cat.snapshotId,
          scope: { geo, nace, period, compare },
          params,
          result,
          curve: qs.map((q) => ({ q, profit: profitAt(q) })),
          benchmarks,
          note: 'Ориентир = объём × цена × маржа отрасли / 100. Это статистическая средняя, не прогноз для конкретного бизнеса.',
        },
        200,
      );
    },
  );
  return r;
}

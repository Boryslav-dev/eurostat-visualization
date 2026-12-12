import { createRoute, z } from '@hono/zod-openapi';
import { getCatalog } from '../context.ts';
import { badRequest } from '../problem.ts';
import { adjustmentOf, gaps, kindCandidates, loadPoints, pickSeries, POINT_KINDS, toPoint } from '../repo/points.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, SnapshotLoose } from '../schemas.ts';
import { parseGeo } from '../scope.ts';

const PERIOD = /^\d{4}(-\d{2})?$/;
const CODE = /^[A-Za-z0-9_\-]{1,24}$/;
const qs = (name: string, description: string) => z.string().optional().openapi({ param: { name, in: 'query' }, description });

export function seriesRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/series',
      tags: ['Ряды'],
      summary: 'Временной ряд одной метрики для страны и кода классификатора',
      request: {
        query: z.object({
          geo: qs('geo', 'Страна'),
          metric: z.string().openapi({ param: { name: 'metric', in: 'query' }, example: 'sts.monthly_index' }),
          code: qs('code', 'NACE / COICOP / возраст; "-" для страновых рядов'),
          nace: qs('nace', 'Синоним code'),
          from: qs('from', 'YYYY или YYYY-MM'),
          to: qs('to', 'YYYY или YYYY-MM'),
          adjustment: z.enum(['SCA', 'CA', 'NSA', 'none']).optional().openapi({ param: { name: 'adjustment', in: 'query' } }),
        }),
      },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const def = POINT_KINDS[q.metric];
      if (!def) throw badRequest('unknown_metric', `Неизвестный ряд. Доступны: ${Object.keys(POINT_KINDS).join(', ')}`, { field: 'metric' });
      const geo = parseGeo(q.geo, cat);
      const code = q.code ?? q.nace ?? '-';
      if (!CODE.test(code)) throw badRequest('unknown_code', 'Некорректный код', { field: 'code' });
      for (const [k, v] of [['from', q.from], ['to', q.to]] as const) if (v && !PERIOD.test(v)) throw badRequest('invalid_period', `${k}: формат YYYY или YYYY-MM`, { field: k });
      const candidates = kindCandidates(q.metric, q.adjustment ?? null);
      const recs = await loadPoints(pool, cat.snapshotId, { kinds: candidates, geos: [geo], codes: [code.toUpperCase(), code], from: q.from, to: q.to });
      let s = pickSeries(recs, geo, code.toUpperCase(), candidates);
      if (!s.kind) s = pickSeries(recs, geo, code, candidates);
      const periods = s.points.map((p) => p.period);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          code,
          metric: q.metric,
          label: def.label,
          unit: def.unit,
          base: def.base ?? null,
          adjustment: adjustmentOf(s.kind),
          dataset: s.points[0]?.dataset ?? null,
          points: s.points.map(toPoint),
          gaps: gaps(periods),
        },
        200,
      );
    },
  );
  return r;
}

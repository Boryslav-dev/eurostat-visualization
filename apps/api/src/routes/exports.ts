import { createRoute, z } from '@hono/zod-openapi';
import { getCatalog } from '../context.ts';
import { marketsCsv } from '../csv.ts';
import { newRouter, type Deps } from '../router.ts';
import { CompareQuery, problemResponses } from '../schemas.ts';
import { parseCompareRequest, runCompare } from './markets.ts';

const MAX_EXPORT_ROWS = 5000;

export function exportRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/exports/markets.csv',
      tags: ['Экспорт'],
      summary: 'CSV с теми же строками и порядком, что /markets/compare (без пагинации)',
      request: { query: CompareQuery },
      responses: { 200: { description: 'CSV (UTF-8 BOM, RFC 4180)', content: { 'text/csv': { schema: z.string() } } }, ...problemResponses },
    }),
    async (c) => {
      const cat = await getCatalog(pool);
      const req = { ...parseCompareRequest({ ...c.req.valid('query'), cursor: undefined }, cat, MAX_EXPORT_ROWS), limit: MAX_EXPORT_ROWS };
      const data = await runCompare(pool, cat, req);
      const subject = req.mode === 'country' ? req.nace : req.geo;
      const filename = `business-atlas-${req.mode}-${subject}-${req.period}.csv`.replace(/[^A-Za-z0-9._-]/g, '_');
      return c.body(marketsCsv(data.rows, req.metrics, cat), 200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
      });
    },
  );
  return r;
}

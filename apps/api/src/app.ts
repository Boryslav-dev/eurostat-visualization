import { Scalar } from '@scalar/hono-api-reference';
import { bodyLimit } from 'hono/body-limit';
import { etag } from 'hono/etag';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import { notFound, onError, Problem, problemResponse } from './problem.ts';
import { newRouter, type Deps } from './router.ts';
import { demandRoutes } from './routes/demand.ts';
import { exportRoutes } from './routes/exports.ts';
import { healthRoutes } from './routes/health.ts';
import { insightRoutes } from './routes/insights.ts';
import { conclusionRoutes } from './routes/conclusions.ts';
import { integrationRoutes } from './routes/integrations.ts';
import { marketsRoutes } from './routes/markets.ts';
import { metaRoutes } from './routes/meta.ts';
import { modelRoutes } from './routes/models.ts';
import { opportunityRoutes } from './routes/opportunities.ts';
import { outlookRoutes } from './routes/outlook.ts';
import { qualityRoutes } from './routes/quality.ts';
import { regionRoutes } from './routes/regions.ts';
import { regulationRoutes } from './routes/regulation.ts';
import { researchRoutes } from './routes/research.ts';
import { seriesRoutes } from './routes/series.ts';

export const API_BASE = '/api/v1';
const MAX_BODY_BYTES = 3 * 1024 * 1024;

export function createApp(deps: Deps) {
  const app = newRouter();
  app.use('*', requestId());
  app.use('*', secureHeaders());
  app.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => problemResponse(c, new Problem(413, 'payload_too_large', 'Слишком большой запрос', 'Максимум 3 МБ')) }));
  app.onError(onError);
  app.notFound((c) => problemResponse(c, notFound('Маршрут не найден')));

  const api = newRouter().basePath(API_BASE);
  api.onError(onError);
  api.use('*', etag());
  // Snapshots are immutable between publishes: short browser cache, longer CDN cache. Routes may override.
  api.use('*', async (c, next) => {
    await next();
    if (c.req.method === 'GET' && c.res.status === 200 && !c.res.headers.has('cache-control')) {
      c.header('cache-control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    }
  });

  for (const routes of [
    healthRoutes,
    metaRoutes,
    marketsRoutes,
    seriesRoutes,
    opportunityRoutes,
    regionRoutes,
    demandRoutes,
    insightRoutes,
    conclusionRoutes,
    outlookRoutes,
    regulationRoutes,
    modelRoutes,
    qualityRoutes,
    exportRoutes,
    integrationRoutes,
    researchRoutes,
  ]) {
    api.route('/', routes(deps));
  }

  api.doc('/openapi.json', {
    openapi: '3.0.3',
    info: {
      title: 'Business Atlas Europe API',
      version: '1.0.0',
      description: 'Открытые данные Eurostat/GISCO и снимок атласа 3.0. null означает отсутствие данных (не 0). Все ответы содержат snapshotId.',
    },
  });
  api.get('/docs', Scalar({ url: `${API_BASE}/openapi.json`, pageTitle: 'Business Atlas Europe API' }));

  app.route('/', api);
  return app;
}

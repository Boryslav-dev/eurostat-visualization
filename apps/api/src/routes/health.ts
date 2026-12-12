import { createRoute, z } from '@hono/zod-openapi';
import { getActiveSnapshotId } from '@atlas/db';
import { unavailable } from '../problem.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk } from '../schemas.ts';

export function healthRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({ method: 'get', path: '/healthz', tags: ['Служебное'], summary: 'Процесс жив', responses: jsonOk(z.object({ status: z.literal('ok') })) }),
    (c) => {
      c.header('cache-control', 'no-store');
      return c.json({ status: 'ok' as const }, 200);
    },
  );
  r.openapi(
    createRoute({
      method: 'get',
      path: '/readyz',
      tags: ['Служебное'],
      summary: 'База доступна и есть опубликованный снимок',
      responses: jsonOk(z.object({ status: z.literal('ready'), snapshotId: z.string() })),
    }),
    async (c) => {
      c.header('cache-control', 'no-store');
      let snapshotId: string | null;
      try {
        snapshotId = await getActiveSnapshotId(pool);
      } catch {
        throw unavailable('database_unavailable', 'База данных недоступна');
      }
      if (!snapshotId) throw unavailable('no_snapshot', 'Нет опубликованного снимка данных');
      return c.json({ status: 'ready' as const, snapshotId }, 200);
    },
  );
  return r;
}

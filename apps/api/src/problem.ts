import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

/** RFC 9457 problem details. `detail` must never contain secrets or SQL. */
export class Problem extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    readonly title: string,
    readonly detail?: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(detail ?? title);
  }
}

export const badRequest = (type: string, detail: string, extra: Record<string, unknown> = {}) => new Problem(400, type, 'Некорректный запрос', detail, extra);
export const notFound = (detail: string) => new Problem(404, 'not_found', 'Не найдено', detail);
export const unavailable = (type: string, detail: string) => new Problem(503, type, 'Сервис недоступен', detail);

export function problemResponse(c: Context, p: Problem) {
  const requestId = c.get('requestId' as never) as string | undefined;
  return c.body(
    JSON.stringify({ type: `https://business-atlas.eu/problems/${p.type}`, title: p.title, status: p.status, detail: p.detail, code: p.type, requestId, ...p.extra }),
    p.status as 400,
    { 'content-type': 'application/problem+json; charset=utf-8' },
  );
}

export function onError(err: Error, c: Context) {
  if (err instanceof Problem) return problemResponse(c, err);
  if (err instanceof HTTPException) return problemResponse(c, new Problem(err.status, 'http_error', err.message || 'Ошибка запроса'));
  // Never leak internals: log server-side with the request id, return a generic problem.
  const requestId = c.get('requestId' as never);
  console.error(`[api] ${requestId} ${c.req.method} ${c.req.path}:`, err.message);
  return problemResponse(c, new Problem(500, 'internal_error', 'Внутренняя ошибка', 'Повторите запрос позже'));
}

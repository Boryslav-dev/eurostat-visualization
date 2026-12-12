import type pg from 'pg';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from './env.ts';
import { badRequest, problemResponse } from './problem.ts';

export interface Deps {
  pool: pg.Pool;
  env: Env;
}

export type AppEnv = { Variables: { requestId: string } };

/** Router with zod validation failures mapped to problem+json. */
export function newRouter() {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issues = result.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message }));
        return problemResponse(c, badRequest('validation_error', issues.map((i) => `${i.path || 'body'}: ${i.message}`).join('; '), { issues }));
      }
    },
  });
}

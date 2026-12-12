import { serve } from '@hono/node-server';
import { getPool } from '@atlas/db';
import { createApp } from './app.ts';
import { readEnv } from './env.ts';

const env = readEnv();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(1);
}
const app = createApp({ pool: getPool(url), env });
serve({ fetch: app.fetch, port: env.port }, (info) => console.log(`[api] http://localhost:${info.port}/api/v1/docs`));

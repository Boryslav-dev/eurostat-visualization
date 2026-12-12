import { getRequestListener } from '@hono/node-server';
import { getPool } from '@atlas/db';
import { createApp } from './app.ts';
import { readEnv } from './env.ts';

// Vercel Node.js function entry: one pool per warm instance, small to respect Neon connection limits.
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const app = createApp({ pool: getPool(url), env: readEnv() });

export default getRequestListener(app.fetch);

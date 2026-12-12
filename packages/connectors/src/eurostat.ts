export const EUROSTAT_BASE = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/';

export type EurostatParams = Record<string, string | readonly string[] | undefined>;

export function eurostatUrl(dataset: string, params: EurostatParams): string {
  const url = new URL(encodeURIComponent(dataset), EUROSTAT_BASE);
  url.searchParams.set('format', 'JSON');
  url.searchParams.set('lang', 'en');
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    for (const item of typeof v === 'string' ? [v] : v) url.searchParams.append(k, item);
  }
  return url.toString();
}

export interface FetchOptions {
  retries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Simple global concurrency gate shared by all Eurostat calls in this process.
let active = 0;
const waiters: (() => void)[] = [];
const limit = () => Math.max(1, Number(process.env.MAX_CONCURRENT_FETCHES ?? 4));
async function acquire() {
  if (active < limit()) {
    active++;
    return;
  }
  await new Promise<void>((r) => waiters.push(r));
  active++;
}
function release() {
  active--;
  waiters.shift()?.();
}

export class EurostatHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    body: string,
  ) {
    super(`Eurostat HTTP ${status} for ${url}: ${body.slice(0, 200)}`);
  }
}

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(h);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

/** GET a Eurostat dataset with bounded concurrency, timeout, exponential backoff and Retry-After support. */
export async function fetchEurostat(dataset: string, params: EurostatParams, opts: FetchOptions = {}): Promise<{ doc: unknown; url: string; bytes: number }> {
  const url = eurostatUrl(dataset, params);
  const retries = opts.retries ?? 4;
  const base = opts.baseDelayMs ?? 1000;
  const f = opts.fetchImpl ?? fetch;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await acquire();
    let res: Response;
    try {
      res = await f(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000), headers: { accept: 'application/json' } });
    } catch (err) {
      release();
      lastErr = err;
      if (attempt < retries) await sleep(base * 2 ** attempt);
      continue;
    }
    try {
      if (res.ok) {
        const text = await res.text();
        return { doc: JSON.parse(text), url, bytes: text.length };
      }
      const body = await res.text().catch(() => '');
      lastErr = new EurostatHttpError(res.status, url, body);
      const retriable = res.status === 429 || res.status >= 500;
      if (!retriable || attempt === retries) throw lastErr;
      await sleep(retryAfterMs(res) ?? base * 2 ** attempt);
    } finally {
      release();
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

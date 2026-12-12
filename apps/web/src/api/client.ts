import type { Problem } from './types.ts';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: Problem | null,
  ) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`);
  }
}

export type Params = Record<string, string | number | boolean | null | undefined | readonly string[]>;

/** Canonical query string: sorted keys, arrays comma-joined, empty values dropped (used for cache keys too). */
export function qs(params: Params = {}): string {
  const p = new URLSearchParams();
  for (const k of Object.keys(params).sort()) {
    const v = params[k];
    if (v === undefined || v === null) continue;
    p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const apiUrl = (path: string, params?: Params) => `${API_BASE}${path}${qs(params)}`;

async function handle<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let problem: Problem | null = null;
  try {
    problem = (await res.json()) as Problem;
  } catch {
    problem = null;
  }
  throw new ApiError(res.status, problem);
}

export const api = {
  async get<T>(path: string, params?: Params, signal?: AbortSignal): Promise<T> {
    return handle<T>(await fetch(apiUrl(path, params), { signal, headers: { accept: 'application/json' } }));
  },
  async post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return handle<T>(await fetch(apiUrl(path), { method: 'POST', signal, headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }));
  },
};

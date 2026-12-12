import type { Quality } from '@atlas/domain';

export interface Point {
  value: number | null;
  flags: string[];
  quality: Quality;
  dataset: string;
  source: string;
  raw: string | null;
}

export interface ObsRecord extends Point {
  metric: string;
  geo: string;
  cls: string | null;
  adjustment: string | null;
  dims: Record<string, string>;
  period: string;
}

/** Dims that describe provenance rather than identity: they do not split the logical series. */
const NON_IDENTITY_DIMS = new Set(['dataset', 'basis', 'measure', 'status', 'nationalSource', 'release']);

export function logicalKey(metric: string, geo: string, cls: string | null, adjustment: string | null, dims: Record<string, string>): string {
  const d = Object.entries(dims)
    .filter(([k]) => !NON_IDENTITY_DIMS.has(k))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
  return `${metric}|${geo}|${cls ?? '-'}|${adjustment ?? '-'}|${d}`;
}

/**
 * In-memory index of observations for one snapshot. Later `add` calls override earlier ones for the same
 * logical key + period, so callers add legacy releases first and live releases after.
 */
export class ObsIndex {
  private map = new Map<string, Map<string, Point>>();
  private meta = new Map<string, { metric: string; geo: string; cls: string | null; adjustment: string | null; dims: Record<string, string> }>();

  add(r: ObsRecord): void {
    const key = logicalKey(r.metric, r.geo, r.cls, r.adjustment, r.dims);
    let s = this.map.get(key);
    if (!s) {
      s = new Map();
      this.map.set(key, s);
      this.meta.set(key, { metric: r.metric, geo: r.geo, cls: r.cls, adjustment: r.adjustment, dims: r.dims });
    }
    s.set(r.period, { value: r.value, flags: r.flags, quality: r.quality, dataset: r.dataset, source: r.source, raw: r.raw });
  }

  get(metric: string, geo: string, cls: string | null, period: string, dims: Record<string, string> = {}, adjustment: string | null = null): Point | undefined {
    return this.map.get(logicalKey(metric, geo, cls, adjustment, dims))?.get(period);
  }

  /** All series (with their points) matching metric (+ optional geo). */
  *series(metric: string, filter: { geo?: string } = {}): Generator<{ geo: string; cls: string | null; adjustment: string | null; dims: Record<string, string>; points: Map<string, Point> }> {
    for (const [key, m] of this.meta) {
      if (m.metric !== metric) continue;
      if (filter.geo && m.geo !== filter.geo) continue;
      yield { ...m, points: this.map.get(key)! };
    }
  }

  /** Distinct (geo, cls) pairs present for a metric. */
  pairs(metric: string): { geo: string; cls: string | null }[] {
    const seen = new Set<string>();
    const out: { geo: string; cls: string | null }[] = [];
    for (const m of this.meta.values()) {
      if (m.metric !== metric) continue;
      const k = `${m.geo}|${m.cls}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ geo: m.geo, cls: m.cls });
    }
    return out;
  }
}

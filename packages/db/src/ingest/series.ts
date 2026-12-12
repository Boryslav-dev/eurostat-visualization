import { createHash } from 'node:crypto';
import type pg from 'pg';
import { qualityFromFlags, splitFlags, type Quality, type ReasonCode } from '@atlas/domain';

type Q = Pick<pg.PoolClient, 'query'>;

export type Freq = 'A' | 'Q' | 'M' | 'S';

export interface SeriesSpec {
  datasetId: number;
  metric: string;
  geoId: number;
  classMemberId: number | null;
  freq: Freq;
  unit: string;
  adjustment?: string | null;
  baseYear?: number | null;
  dims?: Record<string, string>;
}

export interface ObsInput {
  period: string;
  value: number | null;
  raw?: string | null;
  flags?: string;
  quality?: Quality;
  reason?: ReasonCode | null;
}

export function seriesFingerprint(s: SeriesSpec): string {
  const dims = Object.entries(s.dims ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const key = [s.datasetId, s.metric, s.geoId, s.classMemberId ?? '-', s.freq, s.unit, s.adjustment ?? '-', s.baseYear ?? '-', JSON.stringify(dims)].join('|');
  return createHash('sha1').update(key).digest('hex');
}

/** Period label → first day of the period. Accepts YYYY, YYYY-MM, YYYY-Qn, YYYY-Sn. */
export function periodStart(label: string): string {
  let m = /^(\d{4})$/.exec(label);
  if (m) return `${m[1]}-01-01`;
  m = /^(\d{4})-(\d{2})$/.exec(label);
  if (m) return `${m[1]}-${m[2]}-01`;
  m = /^(\d{4})-?Q([1-4])$/.exec(label);
  if (m) return `${m[1]}-${String((Number(m[2]) - 1) * 3 + 1).padStart(2, '0')}-01`;
  m = /^(\d{4})-?S([12])$/.exec(label);
  if (m) return `${m[1]}-${m[2] === '1' ? '01' : '07'}-01`;
  throw new Error(`Unsupported period label: ${label}`);
}

interface PendingObs {
  fp: string;
  start: string;
  label: string;
  value: number | null;
  raw: string | null;
  flags: string;
  quality: Quality;
  reason: string | null;
}

/** Accumulates series + observations in memory and writes them with set-based, idempotent inserts. */
export class ObservationBuffer {
  private series = new Map<string, SeriesSpec>();
  private obs: PendingObs[] = [];

  add(spec: SeriesSpec, o: ObsInput): void {
    if (o.value !== null && !Number.isFinite(o.value)) o = { ...o, value: null };
    const fp = seriesFingerprint(spec);
    if (!this.series.has(fp)) this.series.set(fp, spec);
    const flags = splitFlags(o.flags).join('');
    const hasValue = o.value !== null;
    const quality = o.quality ?? qualityFromFlags(splitFlags(o.flags), hasValue);
    const reason = o.reason !== undefined ? o.reason : hasValue ? null : flags.includes('c') ? 'suppressed' : 'missing';
    this.obs.push({ fp, start: periodStart(o.period), label: o.period, value: o.value, raw: o.raw ?? (o.value === null ? null : String(o.value)), flags, quality, reason });
  }

  get size(): { series: number; observations: number } {
    return { series: this.series.size, observations: this.obs.length };
  }

  /** Write everything; `releaseFor(datasetId)` gives the release each series' observations belong to. Returns inserted observation count. */
  async flush(q: Q, releaseFor: (datasetId: number) => number, chunk = 20_000): Promise<number> {
    const specs = [...this.series.entries()];
    const ids = new Map<string, number>();
    for (let i = 0; i < specs.length; i += chunk) {
      const part = specs.slice(i, i + chunk);
      await q.query(
        `INSERT INTO series (dataset_id, metric_code, geo_id, class_member_id, freq, source_unit, base_year, adjustment, dimensions_json, fingerprint)
         SELECT d, m, g, c, f, u, b, a, j::jsonb, fp
         FROM unnest($1::int[], $2::text[], $3::int[], $4::int[], $5::text[], $6::text[], $7::int[], $8::text[], $9::text[], $10::text[])
           AS t(d, m, g, c, f, u, b, a, j, fp)
         ON CONFLICT (fingerprint) DO NOTHING`,
        [
          part.map(([, s]) => s.datasetId),
          part.map(([, s]) => s.metric),
          part.map(([, s]) => s.geoId),
          part.map(([, s]) => s.classMemberId),
          part.map(([, s]) => s.freq),
          part.map(([, s]) => s.unit),
          part.map(([, s]) => s.baseYear ?? null),
          part.map(([, s]) => s.adjustment ?? null),
          part.map(([, s]) => JSON.stringify(s.dims ?? {})),
          part.map(([fp]) => fp),
        ],
      );
      const r = await q.query<{ id: number; fingerprint: string }>(`SELECT id, fingerprint FROM series WHERE fingerprint = ANY($1::text[])`, [part.map(([fp]) => fp)]);
      for (const row of r.rows) ids.set(row.fingerprint, row.id);
    }
    let inserted = 0;
    for (let i = 0; i < this.obs.length; i += chunk) {
      const part = this.obs.slice(i, i + chunk);
      const r = await q.query(
        `INSERT INTO observations (series_id, period_start, release_id, period_label, value, raw_value, source_flags, quality_status, reason_code)
         SELECT s, p, r, l, v, raw, CASE WHEN f = '' THEN '{}'::text[] ELSE regexp_split_to_array(f, '') END, qs, rc
         FROM unnest($1::int[], $2::date[], $3::int[], $4::text[], $5::numeric[], $6::text[], $7::text[], $8::text[], $9::text[])
           AS t(s, p, r, l, v, raw, f, qs, rc)
         ON CONFLICT DO NOTHING`,
        [
          part.map((o) => ids.get(o.fp)!),
          part.map((o) => o.start),
          part.map((o) => releaseFor(this.series.get(o.fp)!.datasetId)),
          part.map((o) => o.label),
          part.map((o) => o.value),
          part.map((o) => o.raw),
          part.map((o) => o.flags),
          part.map((o) => o.quality),
          part.map((o) => o.reason),
        ],
      );
      inserted += r.rowCount ?? 0;
    }
    return inserted;
  }
}

import { createHash } from 'node:crypto';

/** Value tuples follow spec §8. `null` = missing; flags strings are raw Eurostat letters. */
type N = number | null;
type F = string;
export interface LegacyDataset {
  countries: Record<string, string>;
  population: Record<string, Record<string, N>>;
  data: Record<string, Record<string, Record<string, [N, N, N, F]>>>;
  labels: Record<string, string>;
  groups: string[];
  extras: string[];
  total: string;
  extended: {
    metrics?: Record<string, Record<string, Record<string, [N, N, N, N, N, N, N, N, N, F]>>>;
    historic?: Record<string, Record<string, [N, N, N]>>;
    cons?: Record<string, Record<string, Record<string, [N, N]>>>;
    labor?: Record<string, Record<string, Record<string, [N, N]>>>;
    lowwedge?: Record<string, Record<string, N>>;
    reg?: Record<string, Record<string, N[]>>;
    tax?: Record<string, N[]>;
    consLabels?: Record<string, string>;
    survivalAnomalies?: { geo: string; year: string; nace: string; age: number; raw: number; rowFlag: string }[];
  };
  atlas: {
    finance?: Record<string, Record<string, Record<string, [N[], F[]]>>>;
    sizes?: Record<string, Record<string, Record<string, Record<string, [N, N, N, F]>>>>;
    real?: Record<string, Record<string, Record<string, [N, F, string]>>>;
    monthly?: Record<string, Record<string, Record<string, [N, F, string]>>>;
    digital?: Record<string, Record<string, Record<string, [N, N, F]>>>;
    imports?: Record<string, Record<string, Record<string, [N, N, F]>>>;
    projection?: Record<string, Record<string, Record<string, N>>>;
    regions?: Record<string, Record<string, Record<string, [N, N, N, N, F]>>>;
    regionNames?: Record<string, string>;
    regionPop?: Record<string, Record<string, N>>;
    regionLabels?: Record<string, string>;
    concentration?: Record<string, Record<string, [N, F]>>;
    audit?: { counts?: Record<string, number>; exceptions?: unknown[][]; [k: string]: unknown };
    survFlags?: Record<string, Record<string, Record<string, F[]>>>;
    demFlags?: Record<string, Record<string, Record<string, F[]>>>;
    regionAudit?: unknown[][];
    sources?: Record<string, { label?: string; updated?: string; [k: string]: unknown }>;
    maps?: unknown;
  };
}

export class LegacyFormatError extends Error {}

const REQUIRED = ['countries', 'population', 'data', 'labels', 'total', 'extended', 'atlas'] as const;
const MAX_BYTES = 64 * 1024 * 1024;

/**
 * Extract the dataset JSON from the legacy atlas HTML. Treats the file as text:
 * finds the opening tag of a <script> element with id="dataset" and type="application/json"
 * and reads up to the next "</script>". No script is executed.
 */
export function extractLegacyDataset(html: string): { json: LegacyDataset; sha256: string; bytes: number } {
  if (html.length > MAX_BYTES) throw new LegacyFormatError(`File too large: ${html.length} bytes`);
  const openTag = /<script\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  let body: string | null = null;
  while ((m = openTag.exec(html))) {
    const attrs = m[1] ?? '';
    if (/\bid\s*=\s*["']dataset["']/i.test(attrs) && /\btype\s*=\s*["']application\/json["']/i.test(attrs)) {
      const start = m.index + m[0].length;
      const end = html.indexOf('</script>', start);
      if (end < 0) throw new LegacyFormatError('Unterminated dataset script block');
      body = html.slice(start, end);
      break;
    }
  }
  if (body === null) throw new LegacyFormatError('script#dataset[type="application/json"] not found');
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch (err) {
    throw new LegacyFormatError(`Dataset JSON is invalid: ${(err as Error).message}`);
  }
  if (!json || typeof json !== 'object') throw new LegacyFormatError('Dataset JSON is not an object');
  const missing = REQUIRED.filter((k) => !(k in (json as object)));
  if (missing.length) throw new LegacyFormatError(`Dataset JSON missing keys: ${missing.join(', ')}`);
  return { json: json as LegacyDataset, sha256: createHash('sha256').update(body).digest('hex'), bytes: Buffer.byteLength(body) };
}

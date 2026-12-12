// CSV helpers: a small RFC 4180 parser, user-export parsers (Trends, Keyword Planner, Places list) and a safe writer.

export interface ParseResult<Row, Meta> {
  rows: Row[];
  meta: Meta;
  warnings: string[];
}

export class CsvFormatError extends Error {}

function detectDelimiter(line: string): string {
  const counts = [',', ';', '\t'].map((d) => [d, line.split(d).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![0];
}

/** Parse delimited text into rows of cells (quotes, escaped quotes, CRLF). */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const d = delimiter ?? detectDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell === '') inQuotes = true;
    else if (c === d) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function num(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const t = raw.trim().replace(/\s/g, '');
  if (t === '' || t === '-' || t === '--') return null;
  const n = Number(t.replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// ---------------- Google Trends (interface CSV export) ----------------

export interface TrendsRow {
  term: string;
  period: string;
  value: number | null;
  raw: string;
  flags: string[];
}
export interface TrendsMeta {
  terms: string[];
  geo: string | null;
  granularity: 'day' | 'week' | 'month' | 'unknown';
  category: string | null;
  scale: 'relative_0_100_per_export';
}

const PERIOD_HEADER = /^(week|month|day|time|date|неделя|месяц|день|дата)$/i;

export function parseTrendsCsv(text: string): ParseResult<TrendsRow, TrendsMeta> {
  const lines = parseDelimited(text, ',');
  const warnings: string[] = [];
  let category: string | null = null;
  const headerIdx = lines.findIndex((r) => PERIOD_HEADER.test((r[0] ?? '').trim()));
  for (const r of lines.slice(0, Math.max(0, headerIdx))) {
    const m = /^(?:category|категория):\s*(.*)$/i.exec(r[0] ?? '');
    if (m) category = m[1]!.trim();
  }
  if (headerIdx < 0) throw new CsvFormatError('Google Trends CSV: header row (Week/Month/Day/Time) not found');
  const header = lines[headerIdx]!;
  const first = header[0]!.trim().toLowerCase();
  const granularity: TrendsMeta['granularity'] = /week|недел/.test(first) ? 'week' : /month|месяц/.test(first) ? 'month' : /day|день/.test(first) ? 'day' : 'unknown';
  let geo: string | null = null;
  const terms = header.slice(1).map((h) => {
    const m = /^(.*?):\s*\((.*)\)\s*$/.exec(h.trim());
    if (m) {
      geo = geo ?? m[2]!.trim();
      return m[1]!.trim();
    }
    return h.trim();
  });
  const rows: TrendsRow[] = [];
  for (const r of lines.slice(headerIdx + 1)) {
    const period = (r[0] ?? '').trim();
    if (!period) continue;
    terms.forEach((term, i) => {
      const raw = (r[i + 1] ?? '').trim();
      if (raw === '<1') rows.push({ term, period, value: null, raw, flags: ['lt1'] });
      else {
        const value = num(raw);
        if (value === null && raw !== '') warnings.push(`Unparsed value "${raw}" for ${term} @ ${period}`);
        rows.push({ term, period, value, raw, flags: [] });
      }
    });
  }
  return { rows, meta: { terms, geo, granularity, category, scale: 'relative_0_100_per_export' }, warnings };
}

// ---------------- Google Ads Keyword Planner (historical metrics export) ----------------

export interface KeywordPlannerRow {
  keyword: string;
  currency: string | null;
  avgMonthlySearches: number | null;
  competition: string | null;
  competitionIndex: number | null;
  monthly: Record<string, number | null>;
}
export interface KeywordPlannerMeta {
  locations: string | null;
  months: string[];
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

export function parseKeywordPlannerCsv(text: string): ParseResult<KeywordPlannerRow, KeywordPlannerMeta> {
  // Exports are often UTF-16; callers pass decoded text. Delimiter is tab or comma.
  const lines = parseDelimited(text, text.includes('\t') ? '\t' : ',');
  const headerIdx = lines.findIndex((r) => /^keyword$/i.test((r[0] ?? '').trim()));
  if (headerIdx < 0) throw new CsvFormatError('Keyword Planner export: "Keyword" header not found');
  const header = lines[headerIdx]!.map((h) => h.trim());
  const col = (re: RegExp) => header.findIndex((h) => re.test(h));
  const iCur = col(/^currency$/i);
  const iAvg = col(/^avg\.? monthly searches$/i);
  const iComp = col(/^competition$/i);
  const iCompIdx = col(/^competition \(indexed value\)$/i);
  const monthCols: [number, string][] = [];
  header.forEach((h, i) => {
    const m = /^searches:\s*([a-z]{3})\w*\s+(\d{4})$/i.exec(h);
    if (m) monthCols.push([i, `${m[2]}-${MONTHS[m[1]!.toLowerCase()] ?? '00'}`]);
  });
  const locations = lines.slice(0, headerIdx).map((r) => r.join(' ').trim()).find((l) => /location/i.test(l)) ?? null;
  const rows: KeywordPlannerRow[] = [];
  for (const r of lines.slice(headerIdx + 1)) {
    const keyword = (r[0] ?? '').trim();
    if (!keyword) continue;
    rows.push({
      keyword,
      currency: iCur >= 0 ? (r[iCur] ?? '').trim() || null : null,
      avgMonthlySearches: iAvg >= 0 ? num(r[iAvg]) : null,
      competition: iComp >= 0 ? (r[iComp] ?? '').trim() || null : null,
      competitionIndex: iCompIdx >= 0 ? num(r[iCompIdx]) : null,
      monthly: Object.fromEntries(monthCols.map(([i, ym]) => [ym, num(r[i])])),
    });
  }
  return { rows, meta: { locations, months: monthCols.map(([, m]) => m).sort() }, warnings: [] };
}

// ---------------- User competitor list (Places/Maps) ----------------

export interface PlaceRow {
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  website: string | null;
  rating: number | null;
}

export function parsePlacesListCsv(text: string): ParseResult<PlaceRow, { columns: string[] }> {
  const lines = parseDelimited(text);
  const header = (lines[0] ?? []).map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iName = find('name', 'название', 'title');
  if (iName < 0) throw new CsvFormatError('Competitor list: "name" column required');
  const idx = {
    address: find('address', 'адрес'),
    lat: find('lat', 'latitude', 'широта'),
    lng: find('lng', 'lon', 'longitude', 'долгота'),
    placeId: find('place_id', 'placeid', 'place id'),
    website: find('website', 'site', 'url', 'сайт'),
    rating: find('rating', 'рейтинг'),
  };
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() || null : null);
  const warnings: string[] = [];
  const rows: PlaceRow[] = [];
  for (const r of lines.slice(1)) {
    const name = get(r, iName);
    if (!name) continue;
    const lat = num(get(r, idx.lat) ?? undefined);
    const lng = num(get(r, idx.lng) ?? undefined);
    if ((lat !== null && Math.abs(lat) > 90) || (lng !== null && Math.abs(lng) > 180)) warnings.push(`Invalid coordinates for "${name}"`);
    rows.push({ name, address: get(r, idx.address), lat, lng, placeId: get(r, idx.placeId), website: get(r, idx.website), rating: num(get(r, idx.rating) ?? undefined) });
  }
  return { rows, meta: { columns: header }, warnings };
}

// ---------------- Writer ----------------

const FORMULA_START = /^[=+\-@\t\r]/;

function cellOut(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 (BOM) RFC 4180 CSV; numbers use '.', null → empty, strings guarded against formula injection. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cellOut).join(',')).join('\r\n') + '\r\n';
}

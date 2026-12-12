import { createHash } from 'node:crypto';
import type pg from 'pg';
import { parseDelimited } from '@atlas/connectors';
import { COUNTRY_CODES } from '@atlas/domain';
import { COUNTRY_GEO_VERSION, ensureClassification, ensureDataset, ensureGeographies, ensureMembers, ensureMetrics, ensureSource, naceParent } from './catalog.ts';
import type { MappedRow } from './eurostat-families.ts';
import { ObservationBuffer } from './series.ts';
import { ensureRelease, finishRun, startRun } from './run.ts';

/** Euro area reference geography (IMF G163 / OECD EA17 / ECB U2 all map here). */
export const EURO_AREA = 'EA20';
/** National statistical offices: published before Eurostat so that Eurostat wins where both exist. */
export const NATIONAL_SOURCES = ['bfs'];

const UA = 'BusinessAtlasEurope/1.0 (open-data research)';
const ISO3: Record<string, string> = {
  AUT: 'AT', BEL: 'BE', BGR: 'BG', GBR: 'GB', HUN: 'HU', DEU: 'DE', DNK: 'DK', IRL: 'IE', ESP: 'ES', ITA: 'IT', LTU: 'LT', NLD: 'NL',
  NOR: 'NO', POL: 'PL', PRT: 'PT', ROU: 'RO', SVK: 'SK', FIN: 'FI', FRA: 'FR', MNE: 'ME', CZE: 'CZ', CHE: 'CH', SWE: 'SE', EST: 'EE',
};

async function get(url: string, headers: Record<string, string> = {}, body?: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'user-agent': UA, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body,
      signal: AbortSignal.timeout(90_000),
    });
    if (res.ok) return res.text();
    if (attempt >= 4 || (res.status < 500 && res.status !== 429)) throw new Error(`${res.status} ${res.statusText} — ${url.slice(0, 120)}`);
    await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
  }
}

function csvRecords(text: string): Record<string, string>[] {
  const [head, ...rows] = parseDelimited(text, ',');
  if (!head) return [];
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]!])));
}

const toNum = (s: string | undefined) => (s === undefined || s === '' || s === 'NaN' ? null : Number(s));
const SDMX_CSV = { accept: 'application/vnd.sdmx.data+csv;version=1.0.0' };
const FC: Record<string, string> = { NGDP_RPCH: 'fc.gdp_growth', PCPIPCH: 'fc.inflation', LUR: 'fc.unemployment', GDPV_ANNPCT: 'fc.gdp_growth', CPIH_YTYPCT: 'fc.inflation', UNR: 'fc.unemployment' };

/** NACE Rev. 2 division → section letter. */
function naceSection(div: number): string | null {
  const ranges: [number, number, string][] = [
    [1, 3, 'A'], [5, 9, 'B'], [10, 33, 'C'], [35, 35, 'D'], [36, 39, 'E'], [41, 43, 'F'], [45, 47, 'G'], [49, 53, 'H'], [55, 56, 'I'], [58, 63, 'J'],
    [64, 66, 'K'], [68, 68, 'L'], [69, 75, 'M'], [77, 82, 'N'], [84, 84, 'O'], [85, 85, 'P'], [86, 88, 'Q'], [90, 93, 'R'], [94, 96, 'S'],
  ];
  return ranges.find(([a, b]) => div >= a && div <= b)?.[2] ?? null;
}

interface ExternalSpec {
  source: { code: string; name: string; website: string; licenseNote: string };
  dataset: string;
  label: string;
  url: string;
  fetch: (since: number) => Promise<MappedRow[]>;
}

const nonCls = { classCode: null, classification: null } as const;

export const EXTERNAL: Record<string, ExternalSpec> = {
  imf: {
    source: { code: 'imf', name: 'IMF World Economic Outlook (SDMX)', website: 'https://data.imf.org', licenseNote: 'IMF terms of use, free with attribution' },
    dataset: 'WEO',
    label: 'IMF World Economic Outlook: GDP growth, inflation, unemployment',
    url: 'https://www.imf.org/en/Publications/WEO',
    fetch: async (since) => {
      const y = new Date().getUTCFullYear();
      const areas = [...Object.keys(ISO3), 'G163'].join('+');
      const text = await get(`https://api.imf.org/external/sdmx/2.1/data/IMF.RES,WEO/${areas}.NGDP_RPCH+PCPIPCH+LUR.A?startPeriod=${since}&endPeriod=${y + 2}`, SDMX_CSV);
      return csvRecords(text).flatMap((r): MappedRow[] => {
        const geo = r.COUNTRY === 'G163' ? EURO_AREA : ISO3[r.COUNTRY!];
        const metric = FC[r.INDICATOR!];
        if (!geo || !metric || !/^\d{4}$/.test(r.TIME_PERIOD ?? '')) return [];
        return [{ ...nonCls, metric, geo, unit: 'percent', freq: 'A', period: r.TIME_PERIOD!, value: toNum(r.OBS_VALUE), dims: { code: 'IMF', release: r.PUBLICATION_DATE ?? '' } }];
      });
    },
  },
  oecd: {
    source: { code: 'oecd', name: 'OECD Economic Outlook (SDMX)', website: 'https://data-explorer.oecd.org', licenseNote: 'CC BY 4.0, © OECD' },
    dataset: 'DF_EO',
    label: 'OECD Economic Outlook: GDP volume growth, inflation, unemployment',
    url: 'https://www.oecd.org/economic-outlook/',
    fetch: async (since) => {
      const y = new Date().getUTCFullYear();
      const areas = [...Object.keys(ISO3), 'EA17'].join('+');
      const text = await get(`https://sdmx.oecd.org/public/rest/data/OECD.ECO.MAD,DSD_EO@DF_EO,/${areas}.GDPV_ANNPCT+CPIH_YTYPCT+UNR.A?startPeriod=${since}&endPeriod=${y + 2}`, SDMX_CSV);
      return csvRecords(text).flatMap((r): MappedRow[] => {
        const geo = r.REF_AREA === 'EA17' ? EURO_AREA : ISO3[r.REF_AREA!];
        const metric = FC[r.MEASURE!];
        if (!geo || !metric || !/^\d{4}$/.test(r.TIME_PERIOD ?? '')) return [];
        return [{ ...nonCls, metric, geo, unit: 'percent', freq: 'A', period: r.TIME_PERIOD!, value: toNum(r.OBS_VALUE), dims: { code: 'OECD' } }];
      });
    },
  },
  ecb: {
    source: { code: 'ecb', name: 'ECB Data Portal — MFI interest rate statistics', website: 'https://data.ecb.europa.eu', licenseNote: 'ECB, free reuse with attribution' },
    dataset: 'MIR',
    label: 'Interest rate on new loans to non-financial corporations up to EUR 0.25 million',
    url: 'https://data.ecb.europa.eu/data/datasets/MIR',
    fetch: async (since) => {
      const areas = [...COUNTRY_CODES.filter((c) => c !== 'GB' && c !== 'CH' && c !== 'NO'), 'GR', 'U2'].join('+');
      const text = await get(`https://data-api.ecb.europa.eu/service/data/MIR/M.${areas}.B.A2A.A.R.2.2240.EUR.N?format=csvdata&startPeriod=${since}-01`);
      return csvRecords(text).flatMap((r): MappedRow[] => {
        const geo = r.REF_AREA === 'U2' ? EURO_AREA : r.REF_AREA!;
        if (!/^\d{4}-\d{2}$/.test(r.TIME_PERIOD ?? '') || (geo !== EURO_AREA && !(COUNTRY_CODES as readonly string[]).includes(geo))) return [];
        return [{ ...nonCls, metric: 'fin.sme_loan_rate', geo, unit: 'percent', freq: 'M', period: r.TIME_PERIOD!, value: toNum(r.OBS_VALUE), dims: { code: 'NFC_SMALL' } }];
      });
    },
  },
  bfs: {
    source: { code: 'bfs', name: 'Swiss Federal Statistical Office (BFS) — business demography', website: 'https://www.bfs.admin.ch', licenseNote: 'OPEN BY, © BFS' },
    dataset: 'px-x-0602030000_202',
    label: 'Unternehmensdemografie: aktive Unternehmen, Neugründungen, Schliessungen nach Wirtschaftsabteilung',
    url: 'https://www.pxweb.bfs.admin.ch/pxweb/de/px-x-0602030000_202/',
    fetch: async (since) => {
      const url = 'https://www.pxweb.bfs.admin.ch/api/v1/de/px-x-0602030000_202/px-x-0602030000_202.px';
      const meta = JSON.parse(await get(url)) as { variables: { code: string; values: string[] }[] };
      const values = (code: string) => meta.variables.find((v) => v.code === code)?.values ?? [];
      const years = values('Jahr').filter((y) => Number(y) >= since);
      const divs = values('Wirtschaftsabteilung');
      const sizes = values('Grössenklasse');
      const query = {
        query: [
          { code: 'Beobachtungseinheit', selection: { filter: 'item', values: ['1', '2', '3'] } },
          { code: 'Wirtschaftsabteilung', selection: { filter: 'item', values: divs } },
          { code: 'Grössenklasse', selection: { filter: 'item', values: sizes } },
          { code: 'Jahr', selection: { filter: 'item', values: years } },
        ],
        response: { format: 'json-stat2' },
      };
      const js = JSON.parse(await get(url, {}, JSON.stringify(query))) as { id: string[]; size: number[]; dimension: Record<string, { category: { index: Record<string, number> } }>; value: (number | null)[] };
      const order = js.id.map((id) => Object.entries(js.dimension[id]!.category.index).sort((a, b) => a[1] - b[1]).map(([k]) => k));
      const strides = js.size.map((_, i) => js.size.slice(i + 1).reduce((a, b) => a * b, 1));
      const dimPos = (name: string) => js.id.indexOf(name);
      const [pU, pD, pS, pY] = ['Beobachtungseinheit', 'Wirtschaftsabteilung', 'Grössenklasse', 'Jahr'].map(dimPos) as [number, number, number, number];
      const METRIC: Record<string, string> = { '1': 'bd.active', '2': 'bd.births', '3': 'bd.deaths' };
      const out: MappedRow[] = [];
      order[pU]!.forEach((u, iu) => {
        order[pD]!.forEach((d, id) => {
          const section = naceSection(Number(d));
          if (!section) return;
          order[pY]!.forEach((y, iy) => {
            // Total over size classes; one missing class means the total is unknown (no imputation).
            let sum: number | null = 0;
            order[pS]!.forEach((_, is) => {
              const idx = [0, 0, 0, 0];
              idx[pU] = iu; idx[pD] = id; idx[pS] = is; idx[pY] = iy;
              const v = js.value[idx.reduce((a, k, i) => a + k * strides[i]!, 0)];
              sum = sum === null || v === null || v === undefined ? null : sum + v;
            });
            // Unpublished cells are not stored: they must never override a value from another source.
            if (sum !== null) out.push({ metric: METRIC[u]!, geo: 'CH', classCode: `${section}${d}`, classification: 'NACE_R2', unit: 'enterprises', freq: 'A', period: y, value: sum, dims: { nationalSource: 'BFS' } });
          });
        });
      });
      return out;
    },
  },
};

export const EXTERNAL_KEYS = Object.keys(EXTERNAL);

type Q = Pick<pg.PoolClient, 'query'>;

async function naceAllowlist(q: Q): Promise<Set<string> | null> {
  const r = await q.query<{ code: string }>(
    `SELECT m.code FROM classification_members m JOIN classifications c ON c.id = m.classification_id
     WHERE c.code = 'NACE_R2' AND (m.name_ru IS NOT NULL OR m.name_original IS NOT NULL)`,
  );
  return r.rows.length ? new Set(r.rows.map((x) => x.code)) : null;
}

/** Fetch non-Eurostat open sources and stage one release each (keyed by payload checksum). */
export async function ingestExternal(pool: pg.Pool, keys: string[], opts: { sinceYear?: number; log?: (m: string) => void } = {}) {
  const log = opts.log ?? (() => {});
  const results: { key: string; status: string; rows: number; error?: string }[] = [];
  const setup = await pool.connect();
  let allow: Set<string> | null;
  try {
    await ensureMetrics(setup);
    await ensureGeographies(setup, [{ scheme: 'EU', version: COUNTRY_GEO_VERSION, code: EURO_AREA, kind: 'eu_aggregate' }]);
    allow = await naceAllowlist(setup);
  } finally {
    setup.release();
  }
  for (const key of keys) {
    const spec = EXTERNAL[key];
    if (!spec) throw new Error(`Unknown external source "${key}". Known: ${EXTERNAL_KEYS.join(', ')}`);
    const client = await pool.connect();
    let runId = 0;
    try {
      await ensureSource(client, { ...spec.source, accessMode: 'open' });
      runId = await startRun(client, 'external-ingest', spec.source.code, { key, dataset: spec.dataset });
      const rows = (await spec.fetch(opts.sinceYear ?? (key === 'bfs' ? 2019 : 2021))).filter((r) => !r.classCode || !allow || allow.has(r.classCode));
      if (!rows.length) throw new Error('empty response');
      const checksum = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`atlas:ingest:${spec.source.code}:${spec.dataset}`]);
      const datasetId = await ensureDataset(client, spec.source.code, spec.dataset, spec.label, spec.url);
      const release = await ensureRelease(client, datasetId, checksum, runId, null, { key });
      if (!release.created) {
        await client.query('COMMIT');
        await finishRun(client, runId, 'skipped', { reason: 'unchanged payload', rows: rows.length });
        results.push({ key, status: 'skipped', rows: 0 });
        log(`  = ${key}: unchanged (${rows.length} rows)`);
        continue;
      }
      const naceCls = await ensureClassification(client, 'NACE_R2', 'NACE_REV_2', 'NACE Rev. 2 (incl. Eurostat aggregates)');
      const naceCodes = [...new Set(rows.map((r) => r.classCode).filter((c): c is string => !!c))];
      const members = await ensureMembers(client, naceCls, naceCodes.map((c) => ({ code: c, parentCode: naceParent(c) })));
      const g = await client.query<{ id: number; code: string }>(`SELECT id, code FROM geographies WHERE scheme IN ('ISO3166','EU')`);
      const gids = new Map(g.rows.map((x) => [x.code, x.id]));
      const buf = new ObservationBuffer();
      for (const r of rows) {
        const geoId = gids.get(r.geo);
        if (geoId === undefined) continue;
        buf.add(
          { datasetId, metric: r.metric, geoId, classMemberId: r.classCode ? members.get(r.classCode) ?? null : null, freq: r.freq, unit: r.unit, dims: r.dims ?? {} },
          { period: r.period, value: r.value },
        );
      }
      const inserted = await buf.flush(client, () => release.id);
      await client.query(`UPDATE dataset_releases SET row_count = $2 WHERE id = $1`, [release.id, inserted]);
      await client.query('COMMIT');
      await finishRun(client, runId, 'succeeded', { rows: rows.length, inserted });
      results.push({ key, status: 'succeeded', rows: inserted });
      log(`  + ${key}: ${inserted} observations`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (runId) await finishRun(client, runId, 'failed', {}, (err as Error).message).catch(() => {});
      results.push({ key, status: 'failed', rows: 0, error: (err as Error).message });
      log(`  ✗ ${key}: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  return results;
}

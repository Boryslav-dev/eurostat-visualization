import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { getPool, importLegacy, migrate, publishSnapshot } from '@atlas/db';
import { freshDb } from '../../../packages/db/test/helpers.ts';
import { parseDelimited } from '@atlas/connectors';
import { createApp } from '../src/app.ts';
import { readEnv } from '../src/env.ts';
import { resetCatalogCache } from '../src/context.ts';

const LEGACY = new URL('../../../legacy/Europe_Business_Demography_2021-2024.html', import.meta.url).pathname;
let pool: pg.Pool;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  if (process.env.API_TEST_REUSE_DB) {
    // Local iteration only: reuse a previously bootstrapped atlas_test_api database.
    pool = getPool(process.env.API_TEST_REUSE_DB);
  } else {
    pool = await freshDb('atlas_test_api');
    await migrate(pool);
    await importLegacy(pool, LEGACY);
    await publishSnapshot(pool);
  }
  resetCatalogCache();
  app = createApp({ pool, env: readEnv({ DATABASE_URL: 'postgres://secret-user:secret-pass@db.internal/atlas' } as NodeJS.ProcessEnv) });
});
afterAll(async () => pool?.end());

const get = async (path: string) => {
  const res = await app.request(`/api/v1${path}`);
  const text = await res.text();
  return { res, text, body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const post = async (path: string, payload: unknown) => {
  const res = await app.request(`/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const text = await res.text();
  return { res, text, body: JSON.parse(text) };
};

describe('health', () => {
  it('healthz and readyz', async () => {
    expect((await get('/healthz')).body).toEqual({ status: 'ok' });
    const r = await get('/readyz');
    expect(r.res.status).toBe(200);
    expect(r.body.snapshotId).toMatch(/^snap-/);
  });
  it('serves OpenAPI', async () => {
    const r = await get('/openapi.json');
    expect(r.body.openapi).toMatch(/^3\./);
    expect(Object.keys(r.body.paths)).toEqual(expect.arrayContaining(['/api/v1/markets/summary', '/api/v1/models/calculate', '/api/v1/opportunities/search']));
  });
});

describe('meta', () => {
  it('lists catalogues, defaults and latest periods per metric', async () => {
    const { body } = await get('/meta');
    expect(body.countries.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['ES', 'PT', 'EU27_2020']));
    expect(body.nace.find((n: { code: string }) => n.code === 'I56').nameRu).toBe('Рестораны, кафе и бары');
    expect(body.latestAvailablePeriod.margin).toBe('2024');
    expect(body.defaults.country).toBe('ES');
  });
});

describe('markets', () => {
  it('summary returns typed metric values with provenance', async () => {
    const { body } = await get('/markets/summary?geo=ES&nace=I56&period=2024&compare=PT');
    expect(body.primary.metrics.margin).toMatchObject({ value: 10.26, unit: 'percent', period: '2024' });
    expect(body.primary.metrics.margin.provenance.dataset).toBe('sbs_ovw_act');
    // Derived metrics cite the dataset of their inputs and the formula.
    expect(body.primary.metrics.netRate.provenance).toMatchObject({ metric: '100×(births−deaths)/active' });
    expect(body.primary.metrics.netRate.provenance.dataset).toBeTruthy();
    expect(body.compare.map((r: { geo: string }) => r.geo)).toEqual(['PT']);
    expect(body.compare[0].metrics.margin.value).toBe(11.84);
    expect(body.eu.geo).toBe('EU27_2020');
    expect(body.snapshotId).toMatch(/^snap-/);
  });
  it('rejects duplicates→dedupe, unknown codes and too many compare countries with problem+json', async () => {
    const dup = await get('/markets/summary?geo=ES&nace=I56&period=2024&compare=PT,PT');
    expect(dup.body.compare).toHaveLength(1);
    const bad = await get('/markets/summary?geo=ES&nace=I56&period=2024&compare=PT,XX');
    expect(bad.res.status).toBe(400);
    expect(bad.res.headers.get('content-type')).toContain('application/problem+json');
    expect(bad.body.code).toBe('unknown_code');
    expect(bad.body.requestId).toBeTruthy();
    const many = await get('/markets/summary?geo=ES&nace=I56&period=2024&compare=PT,NL,HU,AT,BE,DE,FR,IT,SE,DK,FI');
    expect(many.res.status).toBe(400);
    expect(many.body.code).toBe('too_many_compare');
  });
  it('compare is paginated with a stable cursor and CSV matches the JSON rows', async () => {
    const p1 = await get('/markets/compare?mode=country&nace=I56&period=2024&sort=margin&dir=desc&limit=5');
    expect(p1.body.rows).toHaveLength(5);
    const margins = p1.body.rows.map((r: { metrics: { margin: { value: number | null } } }) => r.metrics.margin.value);
    expect([...margins].sort((a, b) => b - a)).toEqual(margins);
    const p2 = await get(`/markets/compare?mode=country&nace=I56&period=2024&sort=margin&dir=desc&limit=5&cursor=${p1.body.nextCursor}`);
    expect(p2.body.rows[0].geo).not.toBe(p1.body.rows[0].geo);
    const csv = await get('/exports/markets.csv?mode=country&nace=I56&period=2024&sort=margin&dir=desc');
    expect(csv.res.headers.get('content-type')).toContain('text/csv');
    const [header, first] = parseDelimited(csv.text.replace(/^\uFEFF/, ''), ',') as [string[], string[]];
    expect(first[header.indexOf('geo')]).toBe(p1.body.rows[0].geo);
    expect(Number(first[header.indexOf('margin_percent')])).toBe(margins[0]);
    expect(first[header.indexOf('snapshot_id')]).toBe(p1.body.snapshotId);
  });
  it('sort outside the allowlist is rejected', async () => {
    const r = await get('/markets/compare?mode=country&nace=I56&period=2024&sort=drop_table');
    expect(r.res.status).toBe(400);
  });
});

describe('models/calculate', () => {
  const params = { capital: 15000, entry: 1500, monthly: 1000, price: 60, varcost: 30, volume: 100, buffer: 3 };
  it('reproduces acceptance numbers and the ES/I56 benchmark', async () => {
    const { body } = await post('/models/calculate', { scope: { geo: 'ES', nace: 'I56', period: '2024', compare: ['PT'] }, params });
    expect(body.result.breakEven).toBe(34);
    expect(body.result.profit).toBe(2000);
    const es = body.benchmarks.find((b: { geo: string }) => b.geo === 'ES');
    expect(es.margin.value).toBe(10.26);
    expect(es.profitAtVolume).toBeCloseTo(615.6, 6);
    expect(body.benchmarks.map((b: { geo: string }) => b.geo)).toEqual(['ES', 'PT', 'EU27_2020']);
  });
  it('switching scope to BE/C19 changes the benchmark lines', async () => {
    const { body } = await post('/models/calculate', { scope: { geo: 'BE', nace: 'C19', period: '2024', compare: [] }, params });
    expect(body.benchmarks.map((b: { geo: string }) => b.geo)).toEqual(['BE', 'EU27_2020']);
    expect(body.benchmarks[0].margin.value).toBe(2.87);
    expect(body.result.breakEven).toBe(34);
  });
});

describe('opportunities', () => {
  it('scores with default weights; coverage ≥ threshold or null score; no survival > 100', async () => {
    const { body } = await post('/opportunities/search', { geo: 'ES', period: '2024', page: 0, pageSize: 50 });
    expect(body.rows.length).toBeGreaterThan(10);
    for (const r of body.rows) {
      if (r.score !== null) expect(r.coverage).toBeGreaterThanOrEqual(75);
      const s3 = r.breakdown.find((b: { key: string }) => b.key === 's3');
      if (s3.value !== null) expect(s3.value).toBeLessThanOrEqual(100);
    }
    expect(body.peersPool.excludesEu).toBe(true);
    expect(body.methodologyVersion).toBe('atlas-index-v1');
  });
  it('null is not zero in filters', async () => {
    const { body } = await post('/opportunities/search', { geo: 'ES', period: '2024', filters: { minMargin: 0 }, pageSize: 100 });
    for (const r of body.rows) expect(r.metrics.margin.value).not.toBeNull();
  });
});

describe('regions', () => {
  it('maps a detailed NACE without a regional group to its parent group, labelled', async () => {
    const { body } = await get('/regions?country=ES&nace=S95&period=2024');
    expect(body.regionGroup).toBe('R_S_X_S94');
    expect(body.mappedFrom).toBe('S');
    expect(body.rows.length).toBeGreaterThan(40);
  });
});

describe('integrations and secrets', () => {
  it('lists all providers; paid ones disabled without keys', async () => {
    const { body, text } = await get('/integrations');
    const ids = body.providers.map((p: { provider: string }) => p.provider);
    expect(ids).toEqual(expect.arrayContaining(['eurostat_nuts3', 'eurostat_sts', 'google_trends', 'google_ads', 'google_places', 'similarweb', 'bris']));
    expect(body.providers.find((p: { provider: string }) => p.provider === 'google_places').status).toBe('disabled');
    expect(text).not.toContain('secret');
  });
  it('provider lookups are refused when disabled', async () => {
    const r = await post('/research/provider-lookups', { provider: 'google_places', params: { query: 'pizza', area: 'Madrid' } });
    expect(r.res.status).toBe(403);
    expect(r.body.code).toBe('provider_disabled');
  });
});

describe('environment screens', () => {
  it('series returns points, unit and gaps', async () => {
    const { body } = await get('/series?geo=ES&metric=sts.monthly_index&code=I56&from=2023-01');
    expect(body.unit).toBe('index');
    expect(body.points.length).toBeGreaterThan(12);
    expect(body.points[0].period >= '2023-01').toBe(true);
    expect(Array.isArray(body.gaps)).toBe(true);
    expect((await get('/series?geo=ES&metric=drop.table')).res.status).toBe(400);
  });
  it('demand: STS, seasonality from unadjusted data, COICOP and projection', async () => {
    const { body } = await get('/demand?geo=ES&nace=I56&compare=PT&coicop=CP11');
    expect(body.geos).toEqual(['ES', 'PT', 'EU27_2020']);
    expect(body.sts.seasonality[0].months).toHaveLength(12);
    expect(body.consumption.growth[0].points.length).toBeGreaterThan(0);
    expect(body.projection.map((p: { code: string }) => p.code)).toEqual(['TOTAL', 'Y15-64', 'Y_GE65']);
  });
  it('regulation: taxes with as-of period, EIB wave rows, labour', async () => {
    const { body } = await get('/regulation?geo=ES&nace=I56&compare=PT&eibWave=2026');
    expect(body.tax[0].cit.asOf).toBe('2025');
    expect(body.tax[0].vat.asOf).toBe('2026-01');
    expect(body.eib.wave).toBe('2026');
    expect(Object.keys(body.eib.rows[0].barriers)).toHaveLength(9);
    expect(body.labour.section).toBe('I');
  });
  it('quality journal lists issues, releases and coverage', async () => {
    const { body } = await get('/quality');
    expect(body.issues.total).toBeGreaterThan(0);
    expect(body.releases.length).toBeGreaterThan(5);
    expect(body.coverage.metrics.find((m: { key: string }) => m.key === 'margin').withValue).toBeGreaterThan(0);
  });
  it('boundaries for NUTS need a country', async () => {
    expect((await get('/boundaries?scheme=nuts&country=XX')).res.status).toBe(400);
    const r = await get('/boundaries?scheme=countries');
    expect(r.res.headers.get('cache-control')).toContain('max-age=86400');
  });
});

describe('research (stateless)', () => {
  it('previews a Trends CSV with "<1" kept as null, not 0', async () => {
    const csv = 'Category: All categories\n\nWeek,pizza: (Spain)\n2024-01-07,54\n2024-01-14,<1\n';
    const r = await post('/research/imports/preview', { kind: 'trends', csv });
    expect(r.res.status).toBe(200);
    expect(r.body.rows[1].value).toBeNull();
    expect(r.body.stored).toBe(false);
  });
  it('rejects malformed CSV with a problem', async () => {
    const r = await post('/research/imports/preview', { kind: 'keyword_planner', csv: 'nothing here' });
    expect(r.res.status).toBe(400);
    expect(r.body.code).toBe('csv_format');
  });
  it('registry check: verified only with a number or link', async () => {
    const ok = await post('/research/registry-checks/validate', { country: 'es', companyName: ' Bar  Pepe ', registrationNumber: 'B123', verified: true });
    expect(ok.body).toMatchObject({ status: 'user_verified', country: 'ES', companyName: 'Bar Pepe' });
    const weak = await post('/research/registry-checks/validate', { country: 'ES', companyName: 'Bar', verified: true });
    expect(weak.body.status).toBe('unverified');
    const bad = await post('/research/registry-checks/validate', { country: 'ES', companyName: 'Bar', url: 'javascript:alert(1)', verified: true });
    expect(bad.res.status).toBe(400);
  });
  it('validation errors are problem+json', async () => {
    const r = await post('/models/calculate', { scope: {}, params: { capital: 'x' } });
    expect(r.res.status).toBe(400);
    expect(r.body.code).toBe('validation_error');
  });
  it('model with non-positive unit contribution has no break-even', async () => {
    const { body } = await post('/models/calculate', { scope: { geo: 'ES', nace: 'I56', period: '2024', compare: [] }, params: { capital: 1, entry: 0, monthly: 100, price: 10, varcost: 10, volume: 5, buffer: 0 } });
    expect(body.result.breakEven).toBeNull();
    expect(body.curve.length).toBeGreaterThan(2);
  });
});

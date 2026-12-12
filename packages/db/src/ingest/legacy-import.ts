import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { extractLegacyDataset, type LegacyDataset } from '@atlas/connectors';
import { EUR_PER_MILLION, EU_AGGREGATE, LEGACY_SOURCE_ID } from '@atlas/domain';
import {
  COUNTRY_GEO_VERSION,
  EIB_KEYS,
  NUTS_GEO_VERSION,
  ensureClassification,
  ensureDataset,
  ensureGeographies,
  ensureMembers,
  ensureMetrics,
  ensureSource,
  isNaceAggregate,
  naceParent,
  type GeoInput,
} from './catalog.ts';
import { ObservationBuffer, type Freq, type SeriesSpec } from './series.ts';
import { ensureRelease, finishRun, startRun } from './run.ts';

type N = number | null | undefined;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const meur = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : n * EUR_PER_MILLION;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** National sources used in the legacy snapshot where Eurostat has no coverage (see legacy notes). */
const NATIONAL_DEMOGRAPHY: Record<string, string> = { GB: 'ONS', CH: 'FSO UDEMO', ME: 'MONSTAT' };
const NATIONAL_POPULATION: Record<string, string> = { GB: 'World Bank SP.POP.TOTL' };

/** Legacy datasets → (code, label). One release per dataset per file checksum. */
const DATASETS = {
  bd: ['bd_size', 'Business demography by size class and NACE Rev. 2 activity'],
  surv: ['bd_9bd_sz_cl_r2', 'Business demography: survival rates (cohorts 1/3/5 years)'],
  hist: ['bd_historic_2020', 'Business demography 2004–2020 archive (survival, 2020)'],
  pop: ['demo_pjan', 'Population on 1 January'],
  sbs: ['sbs_ovw_act', 'Enterprises by detailed NACE Rev. 2 activity and special aggregates'],
  size: ['sbs_sc_ovw', 'Enterprise statistics by size class and NACE Rev. 2 activity'],
  stsA: ['sts_a', 'STS annual volume indices (sts_inpr_a/sts_sepr_a/sts_trtu_a/sts_copr_a)'],
  stsM: ['sts_m', 'STS monthly volume indices (sts_inpr_m/sts_sepr_m/sts_trtu_m/sts_copr_m)'],
  reg: ['bd_hgnace_r', 'Business demography by NACE Rev. 2 and NUTS 3 region'],
  regPop: ['demo_r_pjanaggr3', 'Population on 1 January by NUTS 3 region'],
  dig: ['isoc_e_diin2', 'Digital Intensity by NACE Rev. 2 activity'],
  imp: ['naio_10_cp15', 'Supply table at basic prices'],
  proj: ['proj_25np', 'Population projections EUROPOP2025'],
  conc: ['egr_conc', 'Concentration of MNE groups (experimental)'],
  cons: ['nama_10_cp18', 'Household final consumption expenditure by purpose (COICOP 2018)'],
  lab: ['lc_lci_lev', 'Labour cost levels by NACE Rev. 2 activity'],
  wedge: ['earn_nt_taxwedge', 'Tax rate on low wage earners: tax wedge on labour costs'],
  eib: ['eibis', 'EIB Investment Survey: obstacles to investment (major + minor)'],
  tax: ['tax_snapshot', 'Tax Foundation 2025 (CIT), VAT January 2026, OECD Taxing Wages 2026 (2025 data)'],
} as const;
type DsKey = keyof typeof DATASETS;

export interface LegacyImportResult {
  created: boolean;
  releaseIds: number[];
  observations: number;
  series: number;
  sha256: string;
  bytes: number;
  runId: number;
}

function* entries<T>(o: Record<string, T> | undefined): Generator<[string, T]> {
  if (!o) return;
  for (const k of Object.keys(o)) yield [k, o[k]!];
}

function collectCodes(d: LegacyDataset) {
  const nace = new Set<string>(Object.keys(d.labels));
  const add = (c: string) => nace.add(c);
  for (const [, years] of entries(d.data)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, years] of entries(d.extended.metrics)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, cs] of entries(d.extended.historic)) Object.keys(cs).forEach(add);
  for (const [, years] of entries(d.extended.labor)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, years] of entries(d.atlas.finance)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, years] of entries(d.atlas.sizes)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, cs] of entries(d.atlas.real)) Object.keys(cs).forEach(add);
  for (const [, cs] of entries(d.atlas.monthly)) Object.keys(cs).forEach(add);
  for (const [, years] of entries(d.atlas.regions)) for (const [, gs] of entries(years)) Object.keys(gs).forEach(add);
  for (const [, years] of entries(d.atlas.digital)) for (const [, cs] of entries(years)) Object.keys(cs).forEach(add);
  for (const [, cs] of entries(d.atlas.concentration)) Object.keys(cs).forEach(add);
  for (const a of d.extended.survivalAnomalies ?? []) add(a.nace);
  const cpa = new Set<string>();
  for (const [, years] of entries(d.atlas.imports)) for (const [, ps] of entries(years)) Object.keys(ps).forEach((p) => cpa.add(p));
  const coicop = new Set<string>(Object.keys(d.extended.consLabels ?? {}));
  for (const [, years] of entries(d.extended.cons)) for (const [, cs] of entries(years)) Object.keys(cs).forEach((c) => coicop.add(c));
  return { nace, cpa, coicop };
}

function nutsCountry(nuts: string): string {
  const cc = nuts.slice(0, 2);
  return cc === 'UK' ? 'GB' : cc === 'EL' ? 'GR' : cc;
}

/** Import the legacy atlas snapshot (spec §8). Idempotent per file checksum. */
export async function importLegacy(pool: pg.Pool, htmlPath: string): Promise<LegacyImportResult> {
  const html = await readFile(htmlPath, 'utf8');
  const { json: d, sha256, bytes } = extractLegacyDataset(html);
  const client = await pool.connect();
  let runId = 0;
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('atlas:ingest:legacy'))`);
    runId = await startRun(client, 'legacy-import', null, { path: htmlPath.split('/').pop(), sha256, bytes });
    await client.query('BEGIN');
    await ensureSource(client, {
      code: LEGACY_SOURCE_ID,
      name: 'Business Atlas Europe 3.0 (legacy HTML snapshot)',
      accessMode: 'snapshot',
      licenseNote: 'Derived from Eurostat (CC BY 4.0) and cited national/third-party sources; see atlas notes.',
    });
    await ensureMetrics(client);

    const dsIds = {} as Record<DsKey, number>;
    const releases = {} as Record<DsKey, { id: number; created: boolean }>;
    const releaseByDataset = new Map<number, number>();
    for (const key of Object.keys(DATASETS) as DsKey[]) {
      const [code, label] = DATASETS[key];
      dsIds[key] = await ensureDataset(client, LEGACY_SOURCE_ID, code, label);
      releases[key] = await ensureRelease(client, dsIds[key], sha256, runId, null, { file: htmlPath.split('/').pop(), bytes });
      releaseByDataset.set(dsIds[key], releases[key].id);
    }
    const created = Object.values(releases).some((r) => r.created);
    if (!created) {
      await client.query('COMMIT');
      await finishRun(client, runId, 'skipped', { reason: 'already imported', sha256 });
      return { created: false, releaseIds: Object.values(releases).map((r) => r.id), observations: 0, series: 0, sha256, bytes, runId };
    }

    // ---- Catalogues ----
    const geos: GeoInput[] = [];
    for (const [code, nameRu] of entries(d.countries)) {
      geos.push(
        code === EU_AGGREGATE
          ? { scheme: 'EU', version: COUNTRY_GEO_VERSION, code, kind: 'eu_aggregate', nameRu }
          : { scheme: 'ISO3166', version: COUNTRY_GEO_VERSION, code, kind: 'country', nameRu, countryCode: code },
      );
    }
    for (const nuts of new Set([...Object.keys(d.atlas.regions ?? {}), ...Object.keys(d.atlas.regionPop ?? {})])) {
      geos.push({ scheme: 'NUTS', version: NUTS_GEO_VERSION, code: nuts, kind: 'nuts3', nameOriginal: d.atlas.regionNames?.[nuts] ?? null, countryCode: nutsCountry(nuts) });
    }
    const geoId = await ensureGeographies(client, geos);
    const gid = (code: string): number | undefined => geoId.get(code);

    const codes = collectCodes(d);
    const naceCls = await ensureClassification(client, 'NACE_R2', 'NACE_REV_2', 'NACE Rev. 2 (incl. Eurostat aggregates)');
    const naceIds = await ensureMembers(
      client,
      naceCls,
      [...codes.nace].map((c) => ({
        code: c,
        parentCode: naceParent(c),
        nameRu: d.labels[c] ?? null,
        nameOriginal: d.atlas.regionLabels?.[c] ?? null,
        isAggregate: isNaceAggregate(c),
      })),
    );
    const cpaCls = await ensureClassification(client, 'CPA', 'CPA_2.1', 'CPA (product codes as used in supply tables)');
    const cpaIds = await ensureMembers(client, cpaCls, [...codes.cpa].map((c) => ({ code: c, nameRu: d.labels[c] ?? null })));
    const coicopCls = await ensureClassification(client, 'COICOP', 'COICOP_2018', 'COICOP 2018');
    const coicopIds = await ensureMembers(client, coicopCls, [...codes.coicop].map((c) => ({ code: c, nameRu: d.extended.consLabels?.[c] ?? null, isAggregate: c === 'TOTAL' })));

    // ---- Observations ----
    const buf = new ObservationBuffer();
    const spec = (ds: DsKey, metric: string, geo: string, cls: number | null, freq: Freq, unit: string, extra: Partial<SeriesSpec> = {}): SeriesSpec | null => {
      const g = gid(geo);
      if (g === undefined) return null;
      return { datasetId: dsIds[ds], metric, geoId: g, classMemberId: cls, freq, unit, ...extra };
    };
    const put = (s: SeriesSpec | null, period: string, value: number | null, flags = '', extra: { raw?: string; quality?: 'excluded'; reason?: 'outlier' } = {}) => {
      if (!s) return;
      if (value === null && !/c/.test(flags)) return; // plain gaps are not stored; confidential ones are
      buf.add(s, { period, value, flags, ...extra });
    };

    // Demography: data[g][year][nace] = [active, births, deaths, flags]; per-field flags in atlas.demFlags
    for (const [g, years] of entries(d.data)) {
      const dims = NATIONAL_DEMOGRAPHY[g] ? { nationalSource: NATIONAL_DEMOGRAPHY[g]! } : undefined;
      for (const [y, cs] of entries(years)) {
        for (const [c, t] of entries(cs)) {
          const cls = naceIds.get(c) ?? null;
          const ff = d.atlas.demFlags?.[g]?.[y]?.[c];
          const row = str(t[3]);
          ['bd.active', 'bd.births', 'bd.deaths'].forEach((metric, i) =>
            put(spec('bd', metric, g, cls, 'A', 'enterprises', { dims }), y, num(t[i]), ff?.[i] || row),
          );
        }
      }
    }
    for (const [g, years] of entries(d.population)) {
      const dims = NATIONAL_POPULATION[g] ? { nationalSource: NATIONAL_POPULATION[g]! } : undefined;
      for (const [y, v] of entries(years)) put(spec('pop', 'pop.total', g, null, 'A', 'persons', { dims }), y, num(v));
    }

    // Survival + SBS fallback: extended.metrics[g][y][nace] = [s1,s3,s5,ent,turnMEur,gosMEur,employed,staffMEur,gor,flags]
    for (const [g, years] of entries(d.extended.metrics)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, t] of entries(cs)) {
          const cls = naceIds.get(c) ?? null;
          const sf = d.atlas.survFlags?.[g]?.[y]?.[c];
          const row = str(t[9]);
          ['bd.s1', 'bd.s3', 'bd.s5'].forEach((metric, i) => put(spec('surv', metric, g, cls, 'A', 'percent'), y, num(t[i]), sf?.[i] ?? row));
          if (!d.atlas.finance?.[g]?.[y]?.[c]) {
            const dims = { coverage: 'extended' };
            put(spec('sbs', 'sbs.enterprises', g, cls, 'A', 'enterprises', { dims }), y, num(t[3]), row);
            put(spec('sbs', 'sbs.turnover', g, cls, 'A', 'eur', { dims }), y, meur(t[4]), row);
            put(spec('sbs', 'sbs.gos', g, cls, 'A', 'eur', { dims }), y, meur(t[5]), row);
            put(spec('sbs', 'sbs.employed', g, cls, 'A', 'persons', { dims }), y, num(t[6]), row);
            put(spec('sbs', 'sbs.staff_cost', g, cls, 'A', 'eur', { dims }), y, meur(t[7]), row);
            put(spec('sbs', 'sbs.gor_pc', g, cls, 'A', 'percent', { dims }), y, num(t[8]), row);
          }
        }
      }
    }
    // Survival values outside [0;100] were nulled in the snapshot and listed separately: keep raw for audit.
    for (const a of d.extended.survivalAnomalies ?? []) {
      put(spec('surv', `bd.s${a.age}`, a.geo, naceIds.get(a.nace) ?? null, 'A', 'percent'), a.year, num(a.raw), a.rowFlag, { quality: 'excluded', reason: 'outlier', raw: String(a.raw) });
    }
    for (const [g, cs] of entries(d.extended.historic)) {
      for (const [c, t] of entries(cs)) {
        ['bd.s1', 'bd.s3', 'bd.s5'].forEach((metric, i) => put(spec('hist', metric, g, naceIds.get(c) ?? null, 'A', 'percent', { dims: { series: 'archive_2004_2020' } }), '2020', num(t[i])));
      }
    }

    // Finance: atlas.finance[g][y][nace] = [[ent,turnMEur,gosMEur,employed,staffMEur,gor,vaMEur,lpKEur,employees], flagsByField]
    const FIN: [string, string, (v: unknown) => number | null][] = [
      ['sbs.enterprises', 'enterprises', num],
      ['sbs.turnover', 'eur', meur],
      ['sbs.gos', 'eur', meur],
      ['sbs.employed', 'persons', num],
      ['sbs.staff_cost', 'eur', meur],
      ['sbs.gor_pc', 'percent', num],
      ['sbs.value_added', 'eur', meur],
      ['sbs.labour_productivity', 'eur_per_person', (v) => (num(v) === null ? null : num(v)! * 1000)],
      ['sbs.employees', 'persons', num],
    ];
    for (const [g, years] of entries(d.atlas.finance)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, [vals, fl]] of entries(cs)) {
          const cls = naceIds.get(c) ?? null;
          FIN.forEach(([metric, unit, conv], i) => put(spec('sbs', metric, g, cls, 'A', unit), y, conv(vals?.[i]), str(fl?.[i])));
        }
      }
    }
    // Sizes: atlas.sizes[g][y][nace][size] = [ent, turnMEur, employed, flags]
    for (const [g, years] of entries(d.atlas.sizes)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, sizes] of entries(cs)) {
          const cls = naceIds.get(c) ?? null;
          for (const [size, t] of entries(sizes)) {
            const dims = { size };
            put(spec('size', 'sbs.size.enterprises', g, cls, 'A', 'enterprises', { dims }), y, num(t[0]), str(t[3]));
            put(spec('size', 'sbs.size.turnover', g, cls, 'A', 'eur', { dims }), y, meur(t[1]), str(t[3]));
            put(spec('size', 'sbs.size.employed', g, cls, 'A', 'persons', { dims }), y, num(t[2]), str(t[3]));
          }
        }
      }
    }
    // STS: [index, flags, datasetCode]; base 2021=100 in snapshot; seasonal adjustment not recorded → 'unknown'
    for (const [g, cs] of entries(d.atlas.real)) {
      for (const [c, ys] of entries(cs)) {
        for (const [y, t] of entries(ys)) {
          put(spec('stsA', 'sts.real_index', g, naceIds.get(c) ?? null, 'A', 'index', { baseYear: 2021, adjustment: 'unknown', dims: { dataset: str(t[2]) } }), y, num(t[0]), str(t[1]));
        }
      }
    }
    for (const [g, cs] of entries(d.atlas.monthly)) {
      for (const [c, ms] of entries(cs)) {
        for (const [ym, t] of entries(ms)) {
          put(spec('stsM', 'sts.monthly_index', g, naceIds.get(c) ?? null, 'M', 'index', { adjustment: 'unknown', dims: { dataset: str(t[2]) } }), ym, num(t[0]), str(t[1]));
        }
      }
    }
    // Regions: atlas.regions[nuts][y][group] = [active, births, deaths, s3, flags]
    for (const [nuts, years] of entries(d.atlas.regions)) {
      for (const [y, gs] of entries(years)) {
        for (const [grp, t] of entries(gs)) {
          const cls = naceIds.get(grp) ?? null;
          ['reg.active', 'reg.births', 'reg.deaths', 'reg.s3'].forEach((metric, i) =>
            put(spec('reg', metric, nuts, cls, 'A', i === 3 ? 'percent' : 'enterprises'), y, num(t[i]), str(t[4])),
          );
        }
      }
    }
    for (const [nuts, years] of entries(d.atlas.regionPop)) for (const [y, v] of entries(years)) put(spec('regPop', 'pop.region', nuts, null, 'A', 'persons'), y, num(v));

    // Digital: [pct, version, flags]
    for (const [g, years] of entries(d.atlas.digital)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, t] of entries(cs)) put(spec('dig', 'dig.dii_pct', g, naceIds.get(c) ?? null, 'A', 'percent', { dims: { version: `DII v${num(t[1]) ?? '?'}` } }), y, num(t[0]), str(t[2]));
      }
    }
    // Imports: [importsMEur, totalSupplyMEur, flags] per CPA product
    for (const [g, years] of entries(d.atlas.imports)) {
      for (const [y, ps] of entries(years)) {
        for (const [p, t] of entries(ps)) {
          const cls = cpaIds.get(p) ?? null;
          put(spec('imp', 'imp.imports', g, cls, 'A', 'eur'), y, meur(t[0]), str(t[2]));
          put(spec('imp', 'imp.total_supply', g, cls, 'A', 'eur'), y, meur(t[1]), str(t[2]));
        }
      }
    }
    // Projection: [g][year][age]
    for (const [g, years] of entries(d.atlas.projection)) {
      for (const [y, ages] of entries(years)) {
        for (const [age, v] of entries(ages)) put(spec('proj', 'proj.population', g, null, 'A', 'persons', { dims: { age, projection: 'BSL', release: 'EUROPOP2025' } }), y, num(v));
      }
    }
    // Concentration (EU only): [year][nace] = [cr4, flags]
    for (const [y, cs] of entries(d.atlas.concentration)) {
      for (const [c, t] of entries(cs)) put(spec('conc', 'conc.cr4_employment', EU_AGGREGATE, naceIds.get(c) ?? null, 'A', 'percent', { dims: { status: 'experimental' } }), y, num(t[0]), str(t[1]));
    }
    // Consumption: [realGrowthPct, spendPerCapitaEur]
    for (const [g, years] of entries(d.extended.cons)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, t] of entries(cs)) {
          const cls = coicopIds.get(c) ?? null;
          put(spec('cons', 'cons.real_growth_pct', g, cls, 'A', 'percent'), y, num(t[0]));
          put(spec('cons', 'cons.spend_per_capita', g, cls, 'A', 'eur'), y, num(t[1]));
        }
      }
    }
    // Labour cost: [totalHourlyEur, nonWageHourlyEur]
    for (const [g, years] of entries(d.extended.labor)) {
      for (const [y, cs] of entries(years)) {
        for (const [c, t] of entries(cs)) {
          const cls = naceIds.get(c) ?? null;
          put(spec('lab', 'lab.hourly_total', g, cls, 'A', 'eur_per_hour'), y, num(t[0]));
          put(spec('lab', 'lab.hourly_nonwage', g, cls, 'A', 'eur_per_hour'), y, num(t[1]));
        }
      }
    }
    for (const [g, years] of entries(d.extended.lowwedge)) for (const [y, v] of entries(years)) put(spec('wedge', 'tax.low_wage_wedge', g, null, 'A', 'percent', { dims: { wage: '67% AW' } }), y, num(v));
    // EIBIS waves: 9 obstacles in fixed order
    for (const [g, waves] of entries(d.extended.reg)) {
      for (const [wave, vals] of entries(waves)) EIB_KEYS.forEach((k, i) => put(spec('eib', `eib.${k}`, g, null, 'A', 'percent', { dims: { measure: 'major+minor' } }), wave, num(vals?.[i])));
    }
    // Taxes: [CIT 2025, CIT+dividend 2025, VAT Jan 2026, OECD wedge 2025]
    const TAX: [string, string, string][] = [
      ['tax.cit', '2025', 'Tax Foundation, Integrated Tax Rates 2025'],
      ['tax.cit_dividend', '2025', 'Tax Foundation, Integrated Tax Rates 2025'],
      ['tax.vat', '2026-01', 'Tax Foundation, VAT Rates January 2026'],
      ['tax.oecd_wedge', '2025', 'OECD Taxing Wages 2026, table 1.1 (single, 100% AW)'],
    ];
    for (const [g, vals] of entries(d.extended.tax)) {
      TAX.forEach(([metric, period, basis], i) => put(spec('tax', metric, g, null, period.length === 7 ? 'M' : 'A', 'percent', { dims: { basis } }), period, num(vals?.[i])));
    }

    const counts = buf.size;
    const inserted = await buf.flush(client, (ds) => releaseByDataset.get(ds)!);
    for (const key of Object.keys(DATASETS) as DsKey[]) {
      await client.query(`UPDATE dataset_releases SET row_count = (SELECT count(*) FROM observations WHERE release_id = $1) WHERE id = $1`, [releases[key].id]);
    }

    // Legacy audit trail → quality_issues
    const issues: [number, string | null, string | null, string | null, string | null, string, string, string, string][] = [];
    for (const e of (d.atlas.audit?.exceptions ?? []) as unknown[][]) {
      const [kind, g, y, code, a, b] = e as [string, string, string, string, N, N];
      const isImport = /import/i.test(kind);
      issues.push([
        releases[isImport ? 'imp' : 'bd'].id,
        g,
        code,
        isImport ? 'imp.share' : 'bd.rates',
        y,
        `${a ?? ''} / ${b ?? ''}`,
        'warning',
        isImport ? 'outlier' : 'quarantine',
        kind,
      ]);
    }
    for (const e of (d.atlas.regionAudit ?? []) as unknown[][]) {
      const [nuts, y, grp, indicator, v, flag] = e as [string, string, string, string, N, string];
      issues.push([releases.reg.id, nuts, grp, indicator, y, String(v ?? ''), 'warning', 'outlier', `Regional value excluded${flag ? ` (flag ${flag})` : ''}`]);
    }
    if (issues.length) {
      await client.query(
        `INSERT INTO quality_issues (run_id, release_id, geo, nace, metric, period_label, raw_value, severity, reason_code, rule_version, message)
         SELECT $1, r, g, n, me, p, raw, sev, rc, 'legacy-audit', msg
         FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[]) AS t(r, g, n, me, p, raw, sev, rc, msg)`,
        [runId, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => issues.map((x) => x[i]))],
      );
    }

    await client.query('COMMIT');
    await finishRun(client, runId, 'succeeded', { ...counts, inserted, issues: issues.length, sha256 });
    return { created: true, releaseIds: Object.values(releases).map((r) => r.id), observations: inserted, series: counts.series, sha256, bytes, runId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (runId) await finishRun(client, runId, 'failed', {}, (err as Error).message).catch(() => {});
    throw err;
  } finally {
    await client.query(`SELECT pg_advisory_unlock(hashtext('atlas:ingest:legacy'))`).catch(() => {});
    client.release();
  }
}

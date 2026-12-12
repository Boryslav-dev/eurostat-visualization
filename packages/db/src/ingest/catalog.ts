import type pg from 'pg';

type Q = Pick<pg.PoolClient, 'query'>;

export interface MetricDef {
  code: string;
  unit: string;
  description: string;
  min?: number;
  max?: number;
  aggregation?: 'sum' | 'mean' | 'ratio' | 'none';
}

/** Canonical stored metrics (values stored in canonical units: EUR, persons, %, index). */
export const METRIC_DEFS: MetricDef[] = [
  { code: 'bd.active', unit: 'enterprises', description: 'Active enterprises', min: 0, aggregation: 'sum' },
  { code: 'bd.births', unit: 'enterprises', description: 'Enterprise births', min: 0, aggregation: 'sum' },
  { code: 'bd.deaths', unit: 'enterprises', description: 'Enterprise deaths', min: 0, aggregation: 'sum' },
  { code: 'bd.s1', unit: 'percent', description: '1-year survival rate of enterprises born t−1', min: 0, max: 100 },
  { code: 'bd.s3', unit: 'percent', description: '3-year survival rate of enterprises born t−3', min: 0, max: 100 },
  { code: 'bd.s5', unit: 'percent', description: '5-year survival rate of enterprises born t−5', min: 0, max: 100 },
  { code: 'pop.total', unit: 'persons', description: 'Population on 1 January', min: 0 },
  { code: 'pop.region', unit: 'persons', description: 'Population on 1 January, NUTS 3', min: 0 },
  { code: 'sbs.enterprises', unit: 'enterprises', description: 'SBS number of enterprises', min: 0, aggregation: 'sum' },
  { code: 'sbs.turnover', unit: 'eur', description: 'Net turnover', aggregation: 'sum' },
  { code: 'sbs.gos', unit: 'eur', description: 'Gross operating surplus', aggregation: 'sum' },
  { code: 'sbs.employed', unit: 'persons', description: 'Persons employed', min: 0, aggregation: 'sum' },
  { code: 'sbs.employees', unit: 'persons', description: 'Employees', min: 0, aggregation: 'sum' },
  { code: 'sbs.staff_cost', unit: 'eur', description: 'Personnel costs', aggregation: 'sum' },
  { code: 'sbs.value_added', unit: 'eur', description: 'Value added at factor cost', aggregation: 'sum' },
  { code: 'sbs.gor_pc', unit: 'percent', description: 'Gross operating rate (official)' },
  { code: 'sbs.labour_productivity', unit: 'eur_per_person', description: 'Apparent labour productivity' },
  { code: 'sbs.size.enterprises', unit: 'enterprises', description: 'SBS enterprises by size class', min: 0 },
  { code: 'sbs.size.turnover', unit: 'eur', description: 'Net turnover by size class' },
  { code: 'sbs.size.employed', unit: 'persons', description: 'Persons employed by size class', min: 0 },
  { code: 'sts.real_index', unit: 'index', description: 'STS volume index, annual' },
  { code: 'sts.monthly_index', unit: 'index', description: 'STS volume index, monthly' },
  { code: 'sts.turnover_index', unit: 'index', description: 'STS nominal turnover index (not a volume measure)' },
  { code: 'reg.active', unit: 'enterprises', description: 'Active enterprises, NUTS 3', min: 0 },
  { code: 'reg.births', unit: 'enterprises', description: 'Enterprise births, NUTS 3', min: 0 },
  { code: 'reg.deaths', unit: 'enterprises', description: 'Enterprise deaths, NUTS 3', min: 0 },
  { code: 'reg.s3', unit: 'percent', description: '3-year survival rate, NUTS 3', min: 0, max: 100 },
  { code: 'dig.dii_pct', unit: 'percent', description: 'Enterprises with at least basic digital intensity', min: 0, max: 100 },
  { code: 'imp.imports', unit: 'eur', description: 'Imports of product (P7)' },
  { code: 'imp.total_supply', unit: 'eur', description: 'Total supply at basic prices (TS_BP)' },
  { code: 'proj.population', unit: 'persons', description: 'Projected population', min: 0 },
  { code: 'conc.cr4_employment', unit: 'percent', description: 'CR4 of MNE groups by employment (experimental, EU)', min: 0, max: 100 },
  { code: 'cons.real_growth_pct', unit: 'percent', description: 'Household consumption real growth' },
  { code: 'cons.spend_per_capita', unit: 'eur', description: 'Household consumption per capita' },
  { code: 'lab.hourly_total', unit: 'eur_per_hour', description: 'Labour cost per hour' },
  { code: 'lab.hourly_nonwage', unit: 'eur_per_hour', description: 'Non-wage labour cost per hour' },
  { code: 'tax.cit', unit: 'percent', description: 'Corporate income tax rate (top/standard)' },
  { code: 'tax.cit_dividend', unit: 'percent', description: 'Integrated CIT + dividend tax rate' },
  { code: 'tax.vat', unit: 'percent', description: 'Standard VAT rate' },
  { code: 'tax.oecd_wedge', unit: 'percent', description: 'OECD tax wedge, single worker, average wage' },
  { code: 'pulse.registrations', unit: 'index', description: 'Business registrations index, quarterly (2021=100), sts_rb_q', min: 0 },
  { code: 'pulse.bankruptcies', unit: 'index', description: 'Declarations of bankruptcies index, quarterly (2021=100), sts_rb_q', min: 0 },
  { code: 'price.hicp', unit: 'index', description: 'HICP annual average index by COICOP, prc_hicp_aind', min: 0 },
  { code: 'cost.labour_index', unit: 'index', description: 'Labour cost index (total labour cost, 2020=100), lc_lci_r2_a', min: 0 },
  { code: 'cost.electricity', unit: 'eur_per_kwh', description: 'Electricity price, non-household band IB, excl. VAT, nrg_pc_205', min: 0 },
  { code: 'jobs.vacancy_rate', unit: 'percent', description: 'Job vacancy rate by NACE section, annual average, jvs_a_rate_r2', min: 0, max: 100 },
  { code: 'lab.min_wage', unit: 'eur_per_month', description: 'Statutory monthly minimum wage, EUR, earn_mw_cur', min: 0 },
  { code: 'ppp.pli', unit: 'index', description: 'Price level index (EU27_2020=100), prc_ppp_ind', min: 0 },
  { code: 'ppp.volume_pc', unit: 'index', description: 'Volume index per capita in PPS (EU27_2020=100), prc_ppp_ind', min: 0 },
  { code: 'tour.nights', unit: 'nights', description: 'Nights spent at tourist accommodation, monthly, tour_occ_nim', min: 0 },
  { code: 'tour.region', unit: 'nights', description: 'Nights spent at tourist accommodation by NUTS 3, annual, tour_occ_nin3', min: 0 },
  { code: 'fc.gdp_growth', unit: 'percent', description: 'Real GDP growth, actual and forecast (dims.code = IMF | OECD)' },
  { code: 'fc.inflation', unit: 'percent', description: 'Consumer price inflation, annual average, actual and forecast (IMF | OECD)' },
  { code: 'fc.unemployment', unit: 'percent', description: 'Unemployment rate, actual and forecast (IMF | OECD)', min: 0, max: 100 },
  { code: 'fin.sme_loan_rate', unit: 'percent', description: 'ECB MIR: rate on new loans to non-financial corporations up to EUR 0.25 million', min: 0 },
  { code: 'sent.esi', unit: 'index', description: 'Economic sentiment indicator (long-term average = 100), ei_bssi_m_r2', min: 0 },
  { code: 'sent.consumer', unit: 'balance', description: 'Consumer confidence indicator, balance, ei_bssi_m_r2' },
  { code: 'sent.sector', unit: 'balance', description: 'Confidence indicator by sector (dims.code IND|SERV|RET|CONS), balance, ei_bssi_m_r2' },
  { code: 'inc.disposable_pps', unit: 'pps_per_person', description: 'Disposable household income per inhabitant, PPS, NUTS 2, nama_10r_2hhinc', min: 0 },
  { code: 'tax.low_wage_wedge', unit: 'percent', description: 'Eurostat tax wedge, low wage earner (67% of AW)' },
  ...['demand', 'skills', 'energy', 'digital', 'labor', 'business', 'transport', 'finance', 'uncertainty'].map((k) => ({
    code: `eib.${k}`,
    unit: 'percent',
    description: `EIBIS: share of firms reporting ${k} as an obstacle (major + minor)`,
    min: 0,
    max: 100,
  })),
];

export const EIB_KEYS = ['demand', 'skills', 'energy', 'digital', 'labor', 'business', 'transport', 'finance', 'uncertainty'] as const;

export async function ensureSource(q: Q, s: { code: string; name: string; website?: string; accessMode: 'open' | 'snapshot' | 'manual' | 'licensed'; licenseNote?: string }) {
  await q.query(
    `INSERT INTO sources (code, name, website, access_mode, license_note) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, website = EXCLUDED.website, access_mode = EXCLUDED.access_mode, license_note = EXCLUDED.license_note`,
    [s.code, s.name, s.website ?? null, s.accessMode, s.licenseNote ?? null],
  );
}

export async function ensureDataset(q: Q, sourceCode: string, code: string, label?: string | null, methodologyUrl?: string | null, dims: object = {}): Promise<number> {
  const r = await q.query<{ id: number }>(
    `INSERT INTO datasets (source_code, code, label, methodology_url, dimensions_json) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (source_code, code) DO UPDATE SET label = COALESCE(EXCLUDED.label, datasets.label),
       methodology_url = COALESCE(EXCLUDED.methodology_url, datasets.methodology_url)
     RETURNING id`,
    [sourceCode, code, label ?? null, methodologyUrl ?? null, JSON.stringify(dims)],
  );
  return r.rows[0]!.id;
}

export async function ensureMetrics(q: Q, defs: MetricDef[] = METRIC_DEFS) {
  await q.query(
    `INSERT INTO metrics (code, unit, description, min_value, max_value, aggregation)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::numeric[], $5::numeric[], $6::text[])
     ON CONFLICT (code) DO UPDATE SET unit = EXCLUDED.unit, description = EXCLUDED.description,
       min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, aggregation = EXCLUDED.aggregation`,
    [
      defs.map((d) => d.code),
      defs.map((d) => d.unit),
      defs.map((d) => d.description),
      defs.map((d) => d.min ?? null),
      defs.map((d) => d.max ?? null),
      defs.map((d) => d.aggregation ?? 'none'),
    ],
  );
}

export interface GeoInput {
  scheme: 'ISO3166' | 'EU' | 'NUTS';
  version: string;
  code: string;
  kind: 'country' | 'eu_aggregate' | 'nuts1' | 'nuts2' | 'nuts3';
  nameRu?: string | null;
  nameOriginal?: string | null;
  countryCode?: string | null;
}

export const COUNTRY_GEO_VERSION = '2024';
export const NUTS_GEO_VERSION = 'atlas';

/** Upsert geographies in bulk; returns code → id for the given scheme/version set. */
export async function ensureGeographies(q: Q, geos: GeoInput[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!geos.length) return out;
  const r = await q.query<{ id: number; code: string; scheme: string }>(
    `INSERT INTO geographies (scheme, version, code, kind, name_ru, name_original, country_code)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
     ON CONFLICT (scheme, version, code) DO UPDATE SET
       name_ru = COALESCE(EXCLUDED.name_ru, geographies.name_ru),
       name_original = COALESCE(EXCLUDED.name_original, geographies.name_original),
       country_code = COALESCE(EXCLUDED.country_code, geographies.country_code)
     RETURNING id, code, scheme`,
    [
      geos.map((g) => g.scheme),
      geos.map((g) => g.version),
      geos.map((g) => g.code),
      geos.map((g) => g.kind),
      geos.map((g) => g.nameRu ?? null),
      geos.map((g) => g.nameOriginal ?? null),
      geos.map((g) => g.countryCode ?? null),
    ],
  );
  for (const row of r.rows) out.set(row.code, row.id);
  return out;
}

export async function ensureClassification(q: Q, code: string, version: string, name: string): Promise<number> {
  const r = await q.query<{ id: number }>(
    `INSERT INTO classifications (code, version, name) VALUES ($1,$2,$3)
     ON CONFLICT (code, version) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [code, version, name],
  );
  return r.rows[0]!.id;
}

export interface MemberInput {
  code: string;
  parentCode?: string | null;
  nameRu?: string | null;
  nameOriginal?: string | null;
  isAggregate?: boolean;
  sortOrder?: number | null;
}

export async function ensureMembers(q: Q, classificationId: number, members: MemberInput[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!members.length) return out;
  const r = await q.query<{ id: number; code: string }>(
    `INSERT INTO classification_members (classification_id, code, parent_code, name_ru, name_original, is_aggregate, sort_order)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::int[])
     ON CONFLICT (classification_id, code) DO UPDATE SET
       parent_code = COALESCE(EXCLUDED.parent_code, classification_members.parent_code),
       name_ru = COALESCE(EXCLUDED.name_ru, classification_members.name_ru),
       name_original = COALESCE(EXCLUDED.name_original, classification_members.name_original),
       is_aggregate = EXCLUDED.is_aggregate OR classification_members.is_aggregate,
       sort_order = COALESCE(EXCLUDED.sort_order, classification_members.sort_order)
     RETURNING id, code`,
    [
      classificationId,
      members.map((m) => m.code),
      members.map((m) => m.parentCode ?? null),
      members.map((m) => m.nameRu ?? null),
      members.map((m) => m.nameOriginal ?? null),
      members.map((m) => m.isAggregate ?? false),
      members.map((m) => m.sortOrder ?? null),
    ],
  );
  for (const row of r.rows) out.set(row.code, row.id);
  return out;
}

/** NACE parent heuristic: section letter for divisions/groups; aggregates have none. */
export function naceParent(code: string): string | null {
  if (/^[A-U]$/.test(code)) return null;
  const m = /^([A-U])\d/.exec(code);
  return m ? m[1]! : null;
}

export function isNaceAggregate(code: string): boolean {
  return /[-_]/.test(code) || code.includes('ICT') || code === 'S_ALL';
}

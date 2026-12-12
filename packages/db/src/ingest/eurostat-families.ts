import { COUNTRY_CODES, EUR_PER_MILLION, EU_AGGREGATE } from '@atlas/domain';
import type { JsonStatRow } from '@atlas/connectors';
import type { Freq } from './series.ts';

/** Eurostat uses EL/UK; the atlas catalogue uses ISO GR/GB. GB is not in Eurostat business statistics after 2019. */
export const toEurostatGeo = (g: string) => (g === 'GB' ? 'UK' : g === 'GR' ? 'EL' : g);
export const fromEurostatGeo = (g: string) => (g === 'UK' ? 'GB' : g === 'EL' ? 'GR' : g);

export interface MappedRow {
  metric: string;
  geo: string;
  classCode: string | null;
  classification: 'NACE_R2' | null;
  freq: Freq;
  period: string;
  value: number | null;
  unit: string;
  adjustment?: string | null;
  baseYear?: number | null;
  dims?: Record<string, string>;
  flags?: string;
}

export interface FamilyRequest {
  dataset: string;
  params: Record<string, string | string[]>;
  /** Short label for logs. */
  label: string;
}

export interface FamilySpec {
  /** Dimension values that must exist in the response; ingestion fails loudly otherwise. */
  required: Record<string, string[]>;
  requests: (ctx: { geos: string[]; sinceYear: number; regionsByCountry: Record<string, string[]> }) => FamilyRequest[];
  map: (row: JsonStatRow, dataset: string) => MappedRow | null;
}

const GEOS = [...COUNTRY_CODES.filter((g) => g !== 'GB'), EU_AGGREGATE];
const years = (since: number, until = new Date().getUTCFullYear()) => Array.from({ length: until - since + 1 }, (_, i) => String(since + i));

const SBS: Record<string, [string, string, number]> = {
  ENT_NR: ['sbs.enterprises', 'enterprises', 1],
  NETTUR_MEUR: ['sbs.turnover', 'eur', EUR_PER_MILLION],
  GOS_MEUR: ['sbs.gos', 'eur', EUR_PER_MILLION],
  EMP_NR: ['sbs.employed', 'persons', 1],
  SAL_NR: ['sbs.employees', 'persons', 1],
  EXPN_SAL_BEN_MEUR: ['sbs.staff_cost', 'eur', EUR_PER_MILLION],
  AV_MEUR: ['sbs.value_added', 'eur', EUR_PER_MILLION],
  GOR_PC: ['sbs.gor_pc', 'percent', 1],
  LABPRY_TEUR: ['sbs.labour_productivity', 'eur_per_person', 1000],
};

const BD_COUNTS: Record<string, string> = { ENT_NR: 'bd.active', ENT_BRTH_NR: 'bd.births', ENT_DTH_NR: 'bd.deaths' };
const BD_SURV_AGE: Record<string, string> = { Y1: 'bd.s1', Y3: 'bd.s3', Y5: 'bd.s5' };
const REG: Record<string, [string, string]> = {
  ENT_NR: ['reg.active', 'enterprises'],
  ENT_BRTH_NR: ['reg.births', 'enterprises'],
  ENT_DTH_NR: ['reg.deaths', 'enterprises'],
  ENT_SRVLR_BRTH_Y3_PC: ['reg.s3', 'percent'],
};

const STS_MONTHLY = ['sts_inpr_m', 'sts_sepr_m', 'sts_trtu_m', 'sts_copr_m'];
const STS_ANNUAL = ['sts_inpr_a', 'sts_sepr_a', 'sts_trtu_a', 'sts_copr_a'];
/** Volume indicators per STS dataset (production / volume of sales); nominal turnover kept separately. */
const STS_VOLUME: Record<string, string> = { inpr: 'PRD', sepr: 'PRD', trtu: 'VOL_SLS', copr: 'PRD' };

const num = (v: number | null, f = 1) => (v === null ? null : v * f);

export const FAMILIES: Record<string, FamilySpec> = {
  sbs: {
    required: { indic_sbs: Object.keys(SBS) },
    requests: ({ geos, sinceYear }) =>
      geos.map((g) => ({ dataset: 'sbs_ovw_act', label: `sbs ${g}`, params: { geo: toEurostatGeo(g), indic_sbs: Object.keys(SBS), sinceTimePeriod: String(sinceYear) } })),
    map: (r) => {
      const m = SBS[r.coords.indic_sbs!];
      if (!m) return null;
      return { metric: m[0], unit: m[1], value: num(r.value, m[2]), geo: fromEurostatGeo(r.coords.geo!), classCode: r.coords.nace_r2!, classification: 'NACE_R2', freq: 'A', period: r.coords.time! };
    },
  },
  bd: {
    required: { indic_sbs: [...Object.keys(BD_COUNTS), 'ENT_SRVLR_BRTH_PC'], sizeclas: ['TOTAL'], age: ['TOTAL', 'Y1', 'Y3', 'Y5'] },
    requests: ({ geos, sinceYear }) =>
      geos.map((g) => ({
        dataset: 'bd_size',
        label: `bd ${g}`,
        params: { geo: toEurostatGeo(g), sizeclas: 'TOTAL', indic_sbs: [...Object.keys(BD_COUNTS), 'ENT_SRVLR_BRTH_PC'], age: ['TOTAL', 'Y1', 'Y3', 'Y5'], sinceTimePeriod: String(sinceYear) },
      })),
    map: (r) => {
      const base = { geo: fromEurostatGeo(r.coords.geo!), classCode: r.coords.nace_r2!, classification: 'NACE_R2' as const, freq: 'A' as const, period: r.coords.time! };
      const indic = r.coords.indic_sbs!;
      if (BD_COUNTS[indic] && r.coords.age === 'TOTAL') return { ...base, metric: BD_COUNTS[indic]!, unit: 'enterprises', value: r.value };
      if (indic === 'ENT_SRVLR_BRTH_PC' && BD_SURV_AGE[r.coords.age!]) return { ...base, metric: BD_SURV_AGE[r.coords.age!]!, unit: 'percent', value: r.value };
      return null;
    },
  },
  pop: {
    required: {},
    requests: ({ geos, sinceYear }) => [{ dataset: 'demo_pjan', label: 'demo_pjan', params: { geo: geos.map(toEurostatGeo), age: 'TOTAL', sex: 'T', sinceTimePeriod: String(sinceYear) } }],
    map: (r) => ({ metric: 'pop.total', unit: 'persons', value: r.value, geo: fromEurostatGeo(r.coords.geo!), classCode: null, classification: null, freq: 'A', period: r.coords.time! }),
  },
  sts: {
    required: { unit: ['I21'] },
    requests: ({ geos, sinceYear }) => [
      ...STS_MONTHLY.flatMap((ds) =>
        geos.map((g) => ({ dataset: ds, label: `${ds} ${g}`, params: { geo: toEurostatGeo(g), unit: 'I21', s_adj: ['NSA', 'SCA'], sinceTimePeriod: `${sinceYear}-01` } })),
      ),
      ...STS_ANNUAL.map((ds) => ({ dataset: ds, label: ds, params: { geo: geos.map(toEurostatGeo), unit: 'I21', s_adj: ['NSA', 'CA'], sinceTimePeriod: String(sinceYear - 1) } })),
    ],
    map: (r, dataset) => {
      const family = dataset.split('_')[1]!;
      const indic = r.coords.indic_bt!;
      const isVolume = indic === STS_VOLUME[family];
      const isNominal = indic === 'NETTUR';
      if (!isVolume && !isNominal) return null;
      const monthly = dataset.endsWith('_m');
      const metric = isNominal ? 'sts.turnover_index' : monthly ? 'sts.monthly_index' : 'sts.real_index';
      return {
        metric,
        unit: 'index',
        value: r.value,
        geo: fromEurostatGeo(r.coords.geo!),
        classCode: r.coords.nace_r2!,
        classification: 'NACE_R2',
        freq: monthly ? 'M' : 'A',
        period: r.coords.time!,
        adjustment: r.coords.s_adj!,
        baseYear: 2021,
        dims: { dataset, indic_bt: indic, unit: r.coords.unit!, freq: monthly ? 'M' : 'A' },
      };
    },
  },
  regions: {
    required: {},
    requests: ({ geos, sinceYear, regionsByCountry }): FamilyRequest[] =>
      geos
        .filter((g) => g !== EU_AGGREGATE && regionsByCountry[g]?.length)
        .flatMap((g): FamilyRequest[] => [
          { dataset: 'bd_hgnace_r', label: `bd_hgnace_r ${g}`, params: { geo: regionsByCountry[g]!, indic_sbs: Object.keys(REG), sinceTimePeriod: String(sinceYear) } },
          { dataset: 'demo_r_pjanaggr3', label: `demo_r_pjanaggr3 ${g}`, params: { geo: regionsByCountry[g]!, age: 'TOTAL', sex: 'T', sinceTimePeriod: String(sinceYear) } },
        ]),
    map: (r, dataset) => {
      if (dataset === 'demo_r_pjanaggr3') return { metric: 'pop.region', unit: 'persons', value: r.value, geo: r.coords.geo!, classCode: null, classification: null, freq: 'A', period: r.coords.time! };
      const m = REG[r.coords.indic_sbs!];
      if (!m) return null;
      return { metric: m[0], unit: m[1], value: r.value, geo: r.coords.geo!, classCode: r.coords.nace_r2!, classification: 'NACE_R2', freq: 'A', period: r.coords.time! };
    },
  },
};

export const DEFAULT_FAMILIES = ['sbs', 'bd', 'pop', 'sts'];
export const ALL_FAMILIES = Object.keys(FAMILIES);
export const DEFAULT_GEOS = GEOS;
export { years };

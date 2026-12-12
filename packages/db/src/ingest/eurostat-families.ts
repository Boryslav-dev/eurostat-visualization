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

/** Non-catalogue codes (Eurostat NACE groups, COICOP, PPP categories) travel in dims.code, not classCode. */
const RB_NACE = ['B-S_X_O_S94', 'B-E', 'F', 'G', 'H', 'I', 'J', 'K-N', 'P-S_X_S94'];
export const HICP_CODES = ['CP00', 'CP01', 'CP1111', 'CP112', 'CP1211', 'CP0732', 'CP096'];
const COUNTRY_SET = new Set<string>(COUNTRY_CODES);
const nonCls = { classCode: null, classification: null } as const;

const SENT: Record<string, [string, string | null]> = {
  'BS-ESI-I': ['sent.esi', null],
  'BS-CSMCI-BAL': ['sent.consumer', null],
  'BS-ICI-BAL': ['sent.sector', 'IND'],
  'BS-SCI-BAL': ['sent.sector', 'SERV'],
  'BS-RCI-BAL': ['sent.sector', 'RET'],
  'BS-CCI-BAL': ['sent.sector', 'CONS'],
};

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
  pulse: {
    required: { indic_bt: ['REG', 'BKRT'] },
    requests: ({ geos, sinceYear }) => [
      { dataset: 'sts_rb_q', label: 'sts_rb_q', params: { geo: geos.map(toEurostatGeo), unit: 'I21', s_adj: ['NSA', 'SCA'], indic_bt: ['REG', 'BKRT'], nace_r2: RB_NACE, sinceTimePeriod: `${sinceYear - 1}-Q1` } },
    ],
    map: (r) => ({
      ...nonCls,
      metric: r.coords.indic_bt === 'REG' ? 'pulse.registrations' : 'pulse.bankruptcies',
      unit: 'index',
      value: r.value,
      geo: fromEurostatGeo(r.coords.geo!),
      freq: 'Q',
      period: r.coords.time!,
      adjustment: r.coords.s_adj!,
      baseYear: 2021,
      dims: { code: r.coords.nace_r2! },
    }),
  },
  prices: {
    required: {},
    requests: ({ geos, sinceYear }): FamilyRequest[] => [
      { dataset: 'prc_hicp_aind', label: 'prc_hicp_aind', params: { geo: geos.map(toEurostatGeo), unit: 'INX_A_AVG', coicop: HICP_CODES, sinceTimePeriod: String(sinceYear) } },
      { dataset: 'lc_lci_r2_a', label: 'lc_lci_r2_a', params: { geo: geos.map(toEurostatGeo), unit: 'I20', lcstruct: 'D1_D4_MD5', sinceTimePeriod: String(sinceYear) } },
      { dataset: 'nrg_pc_205', label: 'nrg_pc_205', params: { geo: geos.map(toEurostatGeo), siec: 'E7000', nrg_cons: 'MWH20-499', tax: 'X_VAT', currency: 'EUR', unit: 'KWH', sinceTimePeriod: `${sinceYear}-S1` } },
    ],
    map: (r, dataset) => {
      const base = { ...nonCls, geo: fromEurostatGeo(r.coords.geo!), value: r.value, period: r.coords.time! };
      if (dataset === 'prc_hicp_aind') return { ...base, metric: 'price.hicp', unit: 'index', freq: 'A', dims: { code: r.coords.coicop! } };
      if (dataset === 'lc_lci_r2_a') return { ...base, metric: 'cost.labour_index', unit: 'index', freq: 'A', baseYear: 2020, dims: { code: r.coords.nace_r2! } };
      return { ...base, metric: 'cost.electricity', unit: 'eur_per_kwh', freq: 'S', dims: { code: 'MWH20-499' } };
    },
  },
  ppp: {
    required: {},
    requests: ({ geos, sinceYear }) => [
      { dataset: 'prc_ppp_ind', label: 'prc_ppp_ind', params: { geo: geos.map(toEurostatGeo), na_item: ['PLI_EU27_2020', 'VI_PPS_EU27_2020_HAB'], ppp_cat: ['GDP', 'A01'], sinceTimePeriod: String(sinceYear) } },
    ],
    map: (r) => ({
      ...nonCls,
      metric: r.coords.na_item === 'PLI_EU27_2020' ? 'ppp.pli' : 'ppp.volume_pc',
      unit: 'index',
      value: r.value,
      geo: fromEurostatGeo(r.coords.geo!),
      freq: 'A',
      period: r.coords.time!,
      dims: { code: r.coords.ppp_cat! },
    }),
  },
  tourism: {
    required: {},
    requests: ({ geos, sinceYear }): FamilyRequest[] => [
      { dataset: 'tour_occ_nim', label: 'tour_occ_nim', params: { geo: geos.map(toEurostatGeo), c_resid: ['TOTAL', 'FOR'], unit: 'NR', nace_r2: 'I551-I553', sinceTimePeriod: `${sinceYear - 2}-01` } },
      { dataset: 'tour_occ_nin3', label: 'tour_occ_nin3', params: { c_resid: 'TOTAL', unit: ['NR', 'P_THAB'], nace_r2: 'I551-I553', sinceTimePeriod: String(sinceYear) } },
    ],
    map: (r, dataset) => {
      if (dataset === 'tour_occ_nim') {
        return { ...nonCls, metric: 'tour.nights', unit: 'nights', value: r.value, geo: fromEurostatGeo(r.coords.geo!), freq: 'M', period: r.coords.time!, dims: { code: r.coords.c_resid! } };
      }
      const g = r.coords.geo!;
      if (!/^[A-Z]{2}[0-9A-Z]{3}$/.test(g) || !COUNTRY_SET.has(fromEurostatGeo(g.slice(0, 2)))) return null;
      return { ...nonCls, metric: 'tour.region', unit: r.coords.unit === 'NR' ? 'nights' : 'per_1000', value: r.value, geo: g, freq: 'A', period: r.coords.time!, dims: { code: r.coords.unit! } };
    },
  },
  labour: {
    required: {},
    requests: ({ geos, sinceYear }): FamilyRequest[] => [
      { dataset: 'earn_mw_cur', label: 'earn_mw_cur', params: { geo: geos.filter((g) => g !== EU_AGGREGATE).map(toEurostatGeo), currency: 'EUR', sinceTimePeriod: `${sinceYear}-S1` } },
    ],
    map: (r) => ({ ...nonCls, metric: 'lab.min_wage', unit: 'eur_per_month', value: r.value, geo: fromEurostatGeo(r.coords.geo!), freq: 'S', period: r.coords.time!, dims: { code: 'EUR' } }),
  },
  jobs: {
    required: {},
    requests: ({ geos, sinceYear }): FamilyRequest[] => [
      { dataset: 'jvs_a_rate_r2', label: 'jvs_a_rate_r2', params: { geo: geos.map(toEurostatGeo), sizeclas: 'TOTAL', unit: 'AVG_A', sinceTimePeriod: String(sinceYear) } },
    ],
    map: (r) => ({ ...nonCls, metric: 'jobs.vacancy_rate', unit: 'percent', value: r.value, geo: fromEurostatGeo(r.coords.geo!), freq: 'A', period: r.coords.time!, dims: { code: r.coords.nace_r2! } }),
  },
  sentiment: {
    required: { indic: ['BS-ESI-I'] },
    requests: ({ geos, sinceYear }): FamilyRequest[] => [
      { dataset: 'ei_bssi_m_r2', label: 'ei_bssi_m_r2', params: { geo: geos.map(toEurostatGeo), indic: Object.keys(SENT), s_adj: 'SA', sinceTimePeriod: `${sinceYear - 1}-01` } },
    ],
    map: (r): MappedRow | null => {
      const m = SENT[r.coords.indic!];
      if (!m) return null;
      return { ...nonCls, metric: m[0], unit: m[0] === 'sent.esi' ? 'index' : 'balance', value: r.value, geo: fromEurostatGeo(r.coords.geo!), freq: 'M', period: r.coords.time!, dims: m[1] ? { code: m[1] } : {} };
    },
  },
  income: {
    required: {},
    requests: ({ geos, sinceYear, regionsByCountry }): FamilyRequest[] =>
      geos
        .filter((g) => g !== EU_AGGREGATE && regionsByCountry[g]?.length)
        .map((g) => ({
          dataset: 'nama_10r_2hhinc',
          label: `nama_10r_2hhinc ${g}`,
          params: { geo: [...new Set(regionsByCountry[g]!.map((c) => c.slice(0, 4)))], unit: 'PPS_EU27_2020_HAB', na_item: 'B6N', direct: 'BAL', sinceTimePeriod: String(sinceYear - 2) },
        })),
    map: (r) => {
      if (!/^[A-Z]{2}[0-9A-Z]{2}$/.test(r.coords.geo!)) return null;
      return { ...nonCls, metric: 'inc.disposable_pps', unit: 'pps_per_person', value: r.value, geo: r.coords.geo!, freq: 'A', period: r.coords.time! };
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

export const DEFAULT_FAMILIES = ['sbs', 'bd', 'pop', 'sts', 'pulse', 'prices', 'ppp', 'tourism', 'labour', 'jobs', 'sentiment', 'income'];
export const ALL_FAMILIES = Object.keys(FAMILIES);
export const DEFAULT_GEOS = GEOS;
export { years };

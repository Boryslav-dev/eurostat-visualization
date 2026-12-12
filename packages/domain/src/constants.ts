// Spec §4 — verbatim. These values reproduce the project snapshot.
export const COUNTRY_CODES = [
  'AT','BE','BG','GB','HU','DE','DK','IE','ES','IT','LT','NL',
  'NO','PL','PT','RO','SK','FI','FR','ME','CZ','CH','SE','EE',
] as const;
export const EU_AGGREGATE = 'EU27_2020';
export const ALL_BUSINESS_NACE = 'B-S_X_O_S94';
export const NACE_VERSION = 'NACE_REV_2';
export const REGION_GROUPS = [
  'B-S_X_O_S94','B-E','F','G','H','I','J','K_L','M_N','P_Q','R_S_X_S94',
] as const;
export const REGIONAL_PARENT_BY_SECTION = {
  B:'B-E', C:'B-E', D:'B-E', E:'B-E', F:'F', G:'G', H:'H', I:'I', J:'J',
  K:'K_L', L:'K_L', M:'M_N', N:'M_N', P:'P_Q', Q:'P_Q',
  R:'R_S_X_S94', S:'R_S_X_S94',
} as const;
export const DEFAULT_SCOPE = {
  country:'ES', nace:ALL_BUSINESS_NACE, period:'2024',
  compare:['ES','PT','NL','HU'], metric:'netRate', coicop:'TOTAL',
  regionGroup:ALL_BUSINESS_NACE, eibWave:2026,
} as const;
export const AVERAGE_YEARS = [2021, 2022, 2023, 2024] as const;
export const SEASONALITY_DEFAULT_YEARS = [2022, 2023, 2024, 2025] as const;
export const SURVIVAL_COHORT_AGES = [1, 3, 5] as const;
export const BREAK_FLAGS = ['b','d'] as const;
export const EUR_PER_MILLION = 1_000_000;
export const PER_1000 = 1_000;
export const MONTHS_PER_YEAR = 12;
export const MAX_COMPARE_COUNTRIES = 10; // owner decision 2026-12-12 (spec: 6)
export const MIN_INDEX_PEERS_PER_METRIC = 4;
export const DEFAULT_MIN_INDEX_COVERAGE_PCT = 75;
export const SCORE_COMPONENTS = [
  { key:'realGrowth',      weight:25, direction:'higher' },
  { key:'margin',          weight:20, direction:'higher' },
  { key:'s3',              weight:15, direction:'higher' },
  { key:'density',         weight:10, direction:'lower'  },
  { key:'turnPc',          weight:10, direction:'higher' },
  { key:'netRate',         weight:10, direction:'higher' },
  { key:'businessBarrier', weight:10, direction:'lower'  },
] as const;
export const MODEL_DEFAULTS = {
  capital:15000, entry:1500, monthly:2500, price:60,
  varcost:30, volume:100, buffer:3,
} as const;
export const DEFAULT_PAGE_SIZE = 35;
export const MAX_PAGE_SIZE = 100;

// --- Project additions (not in spec §4) ---
export type CountryCode = (typeof COUNTRY_CODES)[number];
export type ScoreKey = (typeof SCORE_COMPONENTS)[number]['key'];
export type RegionGroup = (typeof REGION_GROUPS)[number];
export const PERIODS = ['2021', '2022', '2023', '2024', '2025', 'avg'] as const;
export type Period = (typeof PERIODS)[number];
export const INDEX_METHODOLOGY_VERSION = 'atlas-index-v1';
export const LEGACY_SOURCE_ID = 'legacy-atlas-3.0';

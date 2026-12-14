import type { MetricValue, ScenarioParams, Unit } from '@atlas/domain';

export type MV = MetricValue & { n?: number };
export interface MarketRow {
  geo: string;
  nace: string;
  period: string;
  metrics: Record<string, MV>;
}
export interface Point {
  period: string;
  value: number | null;
  flags: string[];
}
export interface GeoSeries {
  geo: string;
  adjustment: string | null;
  dataset: string | null;
  points: Point[];
}

export interface MetricDef {
  key: string;
  unit: Unit;
  label: string;
  short: string;
  group: 'demography' | 'finance' | 'survival' | 'growth' | 'structure' | 'environment';
  code: string;
  description: string;
}

export interface Meta {
  snapshotId: string;
  snapshotCreatedAt: string;
  countries: { code: string; nameRu: string; kind: 'country' | 'eu_aggregate' }[];
  nace: { code: string; nameRu: string; parent: string | null; isAggregate: boolean; isRegionGroup: boolean; regionGroup: string | null }[];
  coicop: { code: string; nameRu: string | null }[];
  regionGroups: { code: string; nameRu: string | null }[];
  periods: {
    all: string[];
    demography: string[];
    sbs: string[];
    survival: string[];
    growth: string[];
    stsMonthly: { from: string | null; to: string | null };
    eib: string[];
    tax: Record<string, string | null>;
  };
  latestAvailablePeriod: Record<string, string | null>;
  metrics: MetricDef[];
  sources: { code: string; name: string; website: string | null; accessMode: string; licenseNote: string | null }[];
  constants: {
    MAX_COMPARE_COUNTRIES: number;
    SCORE_COMPONENTS: readonly { key: string; weight: number; direction: 'higher' | 'lower' }[];
    MODEL_DEFAULTS: ScenarioParams;
    DEFAULT_MIN_INDEX_COVERAGE_PCT: number;
    MIN_INDEX_PEERS_PER_METRIC: number;
    INDEX_METHODOLOGY_VERSION: string;
  };
}

export interface Summary {
  snapshotId: string;
  primary: MarketRow;
  compare: MarketRow[];
  eu: MarketRow | null;
  realIndex: GeoSeries[];
}

export interface ComparePage {
  snapshotId: string;
  rows: MarketRow[];
  total: number;
  nextCursor: string | null;
}

export interface Breakdown {
  key: string;
  value: number | null;
  percentile: number | null;
  weight: number;
  peers: number;
  used: boolean;
  reason: string | null;
}
export interface OpportunityRow {
  geo: string;
  nace: string;
  nameRu: string;
  score: number | null;
  coverage: number;
  breakdown: Breakdown[];
  metrics: Record<string, MV>;
  risk?: { score: number | null; level: RiskLevel | null; coverage: number } | null;
}
export interface Opportunities {
  snapshotId: string;
  total: number;
  allGeos?: boolean;
  rows: OpportunityRow[];
  peersPool: { size: number; geos: string[]; excludesEu: boolean };
  weights: Record<string, number>;
  minCoveragePct: number;
  methodologyVersion: string;
}
export interface OpportunityQuery {
  geo: string;
  allGeos?: boolean;
  nace?: string;
  period: string;
  weights?: Record<string, number>;
  minCoveragePct?: number;
  strict?: boolean;
  filters?: Record<string, number | boolean | undefined>;
  sort?: string;
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface RegionRow {
  nuts: string;
  name: string;
  metrics: Record<string, MV>;
  income?: { value: number; period: string; nuts2: string } | null;
}
export interface Regions {
  snapshotId: string;
  country: string;
  regionGroup: string | null;
  regionGroupName: string | null;
  mappedFrom: string | null;
  note: string | null;
  rows: RegionRow[];
  coverage: { regions: number; withValue: number; pct: number };
}
export interface RegionSummaryGroup {
  group: string;
  name: string;
  density: number | null;
  densityMedian: number | null;
  densityRatio: number | null;
  s3: number | null;
  s3Median: number | null;
  netRate: number | null;
  netRateMedian: number | null;
  regions: number;
  score: number | null;
  reasons: string[];
}
export interface RegionSummary {
  snapshotId: string;
  nuts: string;
  name: string;
  period: string;
  population: number | null;
  income: { value: number; period: string; nuts2: string } | null;
  groups: RegionSummaryGroup[];
}
export interface RegionTrend {
  nuts: string;
  name: string;
  points: { period: string; metrics: Record<string, MV> }[];
}
export interface Boundaries {
  type: 'FeatureCollection';
  version: string | null;
  attribution: string | null;
  features: { type: 'Feature'; id: string; properties: { code: string; name: string; version: string }; geometry: unknown }[];
}

export interface Demand {
  snapshotId: string;
  geos: string[];
  coicop: string;
  sts: {
    monthly: GeoSeries[];
    annual: GeoSeries[];
    seasonality: { geo: string; adjustment: string | null; years: number[]; months: { month: number; index: number | null; n: number }[] }[];
    base: string;
  };
  consumption: { growth: GeoSeries[]; perCapita: GeoSeries[]; share: { geo: string; points: Point[] }[] };
  imports: { cpa: string; rows: (GeoSeries & { meta: Record<string, unknown> | null })[] } | null;
  projection: (GeoSeries & { code: string })[];
}

export interface TaxCell {
  value: number | null;
  asOf: string;
  dataset: string | null;
  flags: string[];
}
export interface Regulation {
  snapshotId: string;
  geos: string[];
  tax: ({ geo: string } & Record<'cit' | 'citDividend' | 'vat' | 'oecdWedge', TaxCell | null>)[];
  labour: {
    section: string;
    sectionName: string | null;
    rows: { geo: string; code: string; period: string | null; hourlyTotal: number | null; hourlyNonwage: number | null; nonwageSharePct: number | null; dataset: string | null }[];
  };
  eib: { wave: string; availableWaves: string[]; rows: { geo: string; barriers: Record<string, number | null> }[]; note: string };
  lowWageWedge: { geo: string; points: Point[] }[];
}

export interface ModelResult {
  snapshotId: string;
  result: { unitContribution: number; revenue: number; profit: number; breakEven: number | null; needed: number; free: number };
  curve: { q: number; profit: number }[];
  benchmarks: { geo: string; margin: MV; profitAtVolume: number | null; avgMonthlyTurnover: number | null; curve: { q: number; profit: number | null }[] }[];
  note: string;
}

export interface Quality {
  snapshotId: string;
  snapshotCreatedAt: string;
  issues: {
    rows: { id: number; geo: string | null; nace: string | null; metric: string | null; period: string | null; rawValue: string | null; severity: string; reason: string; ruleVersion: string; message: string | null; dataset: string | null }[];
    total: number;
    page: number;
    pageSize: number;
  };
  reasons: { reason: string; severity: string; n: number }[];
  runs: { id: number; kind: string; source: string | null; status: string; counters: Record<string, unknown>; error: string | null; startedAt: string; finishedAt: string | null }[];
  releases: { source: string; dataset: string; label: string | null; methodologyUrl: string | null; fetchedAt: string; rowCount: number; status: string; checksum: string }[];
  snapshots: { id: string; createdAt: string; status: string }[];
  coverage: { period: string; rows: number; metrics: { key: string; label: string; withValue: number; pct: number }[] };
}

export interface Integration {
  provider: string;
  name: string;
  status: 'disabled' | 'manual' | 'ready' | 'access_required' | 'quota_exhausted' | 'temporarily_unavailable';
  mode: string;
  manualImport: 'trends' | 'keyword_planner' | 'places_list' | null;
  docsUrl: string;
  use: string;
  note: string;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code: string;
  requestId?: string;
}

export interface Pulse {
  snapshotId: string;
  geo: string;
  nace: string;
  group: { code: string; label: string; exact: boolean };
  series: { geo: string; registrations: { adjustment: string | null; points: Point[] }; bankruptcies: { adjustment: string | null; points: Point[] } }[];
  table: { geo: string; period: string; regYoY: number | null; bkrYoY: number | null }[];
}
type Pt = { period: string; value: number | null };
export interface Costs {
  snapshotId: string;
  priceIndex: { code: string; label: string; exact: boolean };
  labourIndex: { code: string; label: string };
  electricity: { band: string; label: string };
  series: { geo: string; price: Pt[]; labour: Pt[]; electricity: Pt[]; electricityEurKwh: Point[] }[];
  table: { geo: string; year: string; price: number | null; labour: number | null; electricity: number | null; pressure: number | null }[];
  note: string;
}
export interface MarketSize {
  snapshotId: string;
  period: string;
  perYear: boolean;
  rows: { geo: string; turnover: number | null; population: number | null; turnPc: number | null; pli: number | null; turnPcPps: number | null; gdpPcPps: number | null; aicPcPps: number | null; pppYear: string | null }[];
  note: string;
}
export interface Tourism {
  snapshotId: string;
  country: string;
  monthly: { geo: string; total: Point[]; foreign: Point[] }[];
  seasonality: { geo: string; year: string | null; months: (number | null)[] }[];
  table: { geo: string; year: string; nights: number; perCapita: number | null; foreignShare: number | null; yoy: number | null; vs2019: number | null }[];
  regions: { year: string | null; rows: { nuts: string; name: string; nights: number | null; perThousand: number | null }[] };
  note: string;
}

export interface CostStructureRow {
  geo: string;
  staffShare: number | null;
  gosShare: number | null;
  vaShare: number | null;
  purchasesShare: number | null;
  empPerFirm: number | null;
  costPerEmployee: number | null;
  productivity: number | null;
  staffToVa: number | null;
  turnoverPerFirm: number | null;
  staffCostPerFirm: number | null;
  gosPerFirm: number | null;
  pli: number | null;
  pliYear: string | null;
  costPerEmployeePps: number | null;
}
export interface CostStructure { snapshotId: string; nace: string; period: string; rows: CostStructureRow[]; note: string }

export type RiskLevel = 'low' | 'medium' | 'high';
export interface RiskFactorDef { key: string; label: string; dir: 1 | -1; weight: number }
export interface RiskRow {
  geo: string;
  score: number | null;
  level: RiskLevel | null;
  coverage: number;
  factors: { key: string; value: number | null; percentile: number | null; weight: number }[];
}
export interface Risk {
  snapshotId: string;
  nace: string;
  period: string;
  factors: RiskFactorDef[];
  minCoverage: number;
  pulseGroup: { code: string; label: string; exact: boolean };
  rows: RiskRow[];
  history: { year: string; scores: { geo: string; score: number | null; level: RiskLevel | null; coverage: number }[] }[];
  historyNote: string;
  note: string;
}
export interface RiskSectors { snapshotId: string; geo: string; period: string; rows: { nace: string; score: number | null; level: RiskLevel | null; coverage: number }[] }

interface Dated { value: number | null; period: string | null }
export interface StartSide {
  birthRate: number | null;
  deathRate: number | null;
  netRate: number | null;
  s3: number | null;
  density: number | null;
  active: number | null;
  regYoY: number | null;
  bkrYoY: number | null;
  pulsePeriod: string | null;
  electricity: Dated;
  minWage: Dated;
  pli: Dated;
}
export interface CountryStart { snapshotId: string; geo: string; period: string; nace: string; country: StartSide; eu: StartSide }

export type Verdict = 'good' | 'bad' | 'neutral' | 'na';
export interface ConclusionCard { key: string; group: string; title: string; verdict: Verdict; headline: string; text: string; facts: { label: string; value: string; ref?: string }[]; link?: string; refLabel?: string }
export interface MarketTypeCard {
  key: string;
  label: string;
  tone: 'good' | 'warn' | 'neutral' | 'bad';
  matched: number;
  available: number;
  eligible: boolean;
  note: string | null;
  criteria: { label: string; tone: 'good' | 'bad' | 'neutral'; status: 'yes' | 'no' | 'na'; detail: string }[];
}
type Pts = { period: string; value: number | null }[];
export interface Conclusions {
  snapshotId: string;
  geo: string;
  nace: string;
  period: string;
  reference: string;
  marketType: { key: string; label: string; confidence: string; summary: string };
  types: MarketTypeCard[];
  pluses: { key: string; text: string }[];
  minuses: { key: string; text: string }[];
  missing: string[];
  cards: ConclusionCard[];
  trend: { base: string; geo: { geo: string; firms: Pts; volume: Pts; perFirm: Pts; margin: Pts }; ref: { geo: string; firms: Pts; volume: Pts; perFirm: Pts; margin: Pts } | null };
  season: { source: string; years: number; index: number[]; threshold: number | null; lossMonths: string[] | null } | null;
  similar: { geo: string; distance: number; shared: number; alike: string[]; differ: string[] }[];
  riskHistory: { year: string; score: number | null }[];
  notes: string[];
}

type ByYear = Record<string, number | null>;
type FcBlock = { gdp_growth: ByYear; inflation: ByYear; unemployment: ByYear };
export interface Outlook {
  snapshotId: string;
  geo: string;
  years: string[];
  forecasts: { geo: string; imf: FcBlock; oecd: FcBlock }[];
  credit: { geo: Point[]; ref: Point[] };
  sentiment: { esi: Point[]; esiRef: Point[]; consumer: Point[]; sectors: { code: string; value: number | null; period: string | null; ref: number | null }[] };
  income: { median: number | null; rows: { nuts: string; name: string; period: string; value: number }[] };
  sources: { source: string; dataset: string; label: string | null; fetchedAt: string }[];
  osm: { enabled: boolean };
}
export interface CompetitorsList {
  geo: string;
  nace: string;
  mapped: boolean;
  tags: string[];
  enabled: boolean;
  counted: { nuts: string; name: string; total: number; per1000: number | null; fetchedAt: string }[];
}
export interface CompetitorsCount {
  nuts: string;
  name: string;
  nace: string;
  status: 'ok' | 'cached' | 'unmapped' | 'disabled' | 'no_area' | 'quota_exhausted' | 'temporarily_unavailable' | 'unavailable';
  tags?: { label: string; count: number }[];
  total?: number;
  population?: number | null;
  per1000?: number | null;
  fetchedAt?: string;
}

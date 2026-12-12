export type Num = number | null;

export type ReasonCode =
  | 'missing'
  | 'suppressed'
  | 'zero_denominator'
  | 'incompatible_series'
  | 'outlier'
  | 'break'
  | 'quarantine'
  | 'not_applicable';

export type Unit =
  | 'enterprises'
  | 'percent'
  | 'per_1000'
  | 'eur'
  | 'eur_per_person'
  | 'persons'
  | 'index'
  | 'orders'
  | 'eur_per_month'
  | 'eur_per_hour'
  | 'eur_per_kwh'
  | 'nights';

export type Quality = 'published' | 'estimated' | 'provisional' | 'excluded' | 'missing';

export interface Provenance {
  source: string;
  dataset: string;
  metric: string;
}

export interface MetricValue {
  value: Num;
  unit: Unit;
  quality: Quality;
  flags: string[];
  reason: ReasonCode | null;
  period: string;
  provenance: Provenance | null;
}

export interface ScenarioParams {
  capital: number;
  entry: number;
  monthly: number;
  price: number;
  varcost: number;
  volume: number;
  buffer: number;
}

export interface ScenarioResult {
  unitContribution: number;
  revenue: number;
  profit: number;
  breakEven: number | null;
  needed: number;
  free: number;
  profitAt(q: number): number;
}

/** Map raw Eurostat flag letters to a quality label. */
export function qualityFromFlags(flags: readonly string[], hasValue: boolean): Quality {
  if (!hasValue) return 'missing';
  if (flags.includes('p')) return 'provisional';
  if (flags.includes('e')) return 'estimated';
  return 'published';
}

export function splitFlags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return [...new Set(raw.replace(/[^a-z]/gi, '').toLowerCase().split(''))];
}

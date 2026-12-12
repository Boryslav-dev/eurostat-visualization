import { qualityFromFlags, splitFlags, type MetricValue, type ReasonCode, type Unit } from '@atlas/domain';
import { toNum } from '@atlas/db';

export interface MetricDef {
  col: string;
  unit: Unit;
  label: string;
  short: string;
  group: 'demography' | 'finance' | 'survival' | 'growth' | 'structure' | 'environment';
  /** Source metric code shown in provenance. */
  code: string;
  description: string;
}

/** Public metric keys (camelCase) ↔ market_facts columns. Single mapping table for API, CSV and UI. */
export const METRICS: Record<string, MetricDef> = {
  active: { col: 'active', unit: 'enterprises', label: 'Активные предприятия', short: 'Активные', group: 'demography', code: 'ENT_NR', description: 'Число действующих предприятий (бизнес-демография)' },
  births: { col: 'births', unit: 'enterprises', label: 'Открытия', short: 'Открытия', group: 'demography', code: 'ENT_BRTH_NR', description: 'Новые предприятия за год' },
  deaths: { col: 'deaths', unit: 'enterprises', label: 'Закрытия', short: 'Закрытия', group: 'demography', code: 'ENT_DTH_NR', description: 'Прекратившие деятельность предприятия' },
  net: { col: 'net', unit: 'enterprises', label: 'Чистый баланс', short: 'Баланс', group: 'demography', code: 'births − deaths', description: 'Открытия минус закрытия' },
  netRate: { col: 'net_rate', unit: 'percent', label: 'Чистый баланс, % активных', short: 'Баланс, %', group: 'demography', code: '100×(births−deaths)/active', description: '100 × (открытия − закрытия) / активные' },
  birthRate: { col: 'birth_rate', unit: 'percent', label: 'Доля открытий, %', short: 'Открытия, %', group: 'demography', code: '100×births/active', description: '100 × открытия / активные' },
  deathRate: { col: 'death_rate', unit: 'percent', label: 'Доля закрытий, %', short: 'Закрытия, %', group: 'demography', code: '100×deaths/active', description: '100 × закрытия / активные' },
  population: { col: 'population', unit: 'persons', label: 'Население', short: 'Население', group: 'demography', code: 'demo_pjan', description: 'Население на 1 января' },
  density: { col: 'density', unit: 'per_1000', label: 'Плотность, на 1000 жителей', short: 'Плотность', group: 'demography', code: '1000×active/population', description: '1000 × активные / население' },
  relDensity: { col: 'rel_density', unit: 'percent', label: 'Плотность относительно ЕС, %', short: 'Плотн. / ЕС', group: 'demography', code: '100×density/EU_density', description: '100 × плотность / плотность ЕС-27 той же отрасли и периода' },
  sbsEnterprises: { col: 'sbs_enterprises', unit: 'enterprises', label: 'Предприятия (SBS)', short: 'SBS предпр.', group: 'finance', code: 'ENT_NR (SBS)', description: 'Число предприятий в структурной статистике' },
  turnover: { col: 'turnover_eur', unit: 'eur', label: 'Оборот, EUR', short: 'Оборот', group: 'finance', code: 'NETTUR_MEUR', description: 'Чистый оборот, EUR' },
  gos: { col: 'gos_eur', unit: 'eur', label: 'Валовой операционный излишек, EUR', short: 'GOS', group: 'finance', code: 'GOS_MEUR', description: 'Валовой операционный излишек' },
  employed: { col: 'employed', unit: 'persons', label: 'Занятые', short: 'Занятые', group: 'finance', code: 'EMP_NR', description: 'Число занятых' },
  employees: { col: 'employees', unit: 'persons', label: 'Наёмные работники', short: 'Наёмные', group: 'finance', code: 'SAL_NR', description: 'Число наёмных работников' },
  staffCost: { col: 'staff_cost_eur', unit: 'eur', label: 'Расходы на персонал, EUR', short: 'Персонал', group: 'finance', code: 'EXPN_SAL_BEN_MEUR', description: 'Расходы на оплату труда' },
  valueAdded: { col: 'value_added_eur', unit: 'eur', label: 'Добавленная стоимость, EUR', short: 'ДС', group: 'finance', code: 'AV_MEUR', description: 'Добавленная стоимость по факторным ценам' },
  margin: { col: 'margin', unit: 'percent', label: 'Маржа (GOR), %', short: 'Маржа', group: 'finance', code: 'GOR_PC', description: 'Валовой операционный излишек / чистый оборот × 100; официальный GOR при наличии; для 2021–24 — сумма излишков / сумма оборотов' },
  avgTurn: { col: 'avg_turn', unit: 'eur', label: 'Оборот на предприятие, EUR', short: 'Оборот/предпр.', group: 'finance', code: 'turnover/enterprises', description: 'Чистый оборот / число предприятий SBS' },
  turnPc: { col: 'turn_pc', unit: 'eur', label: 'Оборот на жителя, EUR', short: 'Оборот/жит.', group: 'finance', code: 'turnover/population', description: 'Чистый оборот / население' },
  labourProductivity: { col: 'labour_productivity', unit: 'eur_per_person', label: 'Производительность, EUR/чел.', short: 'Произв.', group: 'structure', code: 'LABPRY_TEUR', description: 'Добавленная стоимость / занятые' },
  personnelCostPerEmployee: { col: 'personnel_cost_per_employee', unit: 'eur_per_person', label: 'Расходы на наёмного, EUR/чел.', short: 'Затраты/наёмн.', group: 'structure', code: 'staff_cost/employees', description: 'Расходы на персонал / наёмные' },
  s1: { col: 's1', unit: 'percent', label: 'Выживаемость 1 год, %', short: 'Выжив. 1 г.', group: 'survival', code: 'ENT_SRVLR_BRTH_PC Y1', description: 'Доля предприятий, родившихся в t−1 и живых в t' },
  s3: { col: 's3', unit: 'percent', label: 'Выживаемость 3 года, %', short: 'Выжив. 3 г.', group: 'survival', code: 'ENT_SRVLR_BRTH_PC Y3', description: 'Доля предприятий, родившихся в t−3 и живых в t' },
  s5: { col: 's5', unit: 'percent', label: 'Выживаемость 5 лет, %', short: 'Выжив. 5 л.', group: 'survival', code: 'ENT_SRVLR_BRTH_PC Y5', description: 'Доля предприятий, родившихся в t−5 и живых в t' },
  realGrowth: { col: 'real_growth', unit: 'percent', label: 'Реальный рост, %', short: 'Реал. рост', group: 'growth', code: 'STS volume index', description: 'Год — к предыдущему году; 2021–24 — CAGR 2021→2024 по сопоставимому индексу объёма STS; разрыв ряда блокирует расчёт' },
  realIndex: { col: 'real_index', unit: 'index', label: 'Индекс объёма (2021 = 100)', short: 'Индекс', group: 'growth', code: 'I21', description: 'Индекс объёма производства/продаж STS' },
  sizeShareGe250: { col: 'size_share_ge250', unit: 'percent', label: 'Доля оборота 250+ работников, %', short: 'Доля 250+', group: 'structure', code: 'sbs_sc_ovw', description: 'Оборот предприятий 250+ / общий оборот' },
  digitalPct: { col: 'digital_pct', unit: 'percent', label: 'Цифровая интенсивность (≥ базовой), %', short: 'Цифровизация', group: 'structure', code: 'isoc_e_diin2', description: 'Доля предприятий с базовым и выше уровнем DII' },
  businessBarrier: { col: 'business_barrier', unit: 'percent', label: 'Бизнес-регулирование как препятствие (EIB), %', short: 'Барьер EIB', group: 'environment', code: 'EIBIS', description: 'Доля компаний, называющих бизнес-регулирование препятствием (major + minor), волна EIBIS' },
  cr4Employment: { col: 'cr4_employment', unit: 'percent', label: 'CR4 по занятости (ЕС, эксп.), %', short: 'CR4', group: 'structure', code: 'egr_conc', description: 'Экспериментальный показатель концентрации групп МНП по занятости, только ЕС' },
};

export const METRIC_KEYS = Object.keys(METRICS);
export const FACT_SELECT = METRIC_KEYS.map((k) => `${METRICS[k]!.col}::float8 AS "${k}"`).join(', ');

export type FactRow = Record<string, unknown> & { geo: string; nace: string; period: string; flags: Record<string, string>; reasons: Record<string, ReasonCode>; sources: Record<string, unknown> };

/** Expand compact provenance { "<source>/<dataset>": [cols] , _n, _period } into col → ref. */
export function expandSources(sources: Record<string, unknown>) {
  const out: Record<string, { source: string; dataset: string; n?: number; period?: string }> = {};
  const n = (sources._n ?? {}) as Record<string, number>;
  const period = (sources._period ?? {}) as Record<string, string>;
  for (const [key, cols] of Object.entries(sources)) {
    if (key.startsWith('_') || !Array.isArray(cols)) continue;
    const i = key.indexOf('/');
    for (const col of cols as string[]) out[col] = { source: key.slice(0, i), dataset: key.slice(i + 1), ...(n[col] !== undefined ? { n: n[col] } : {}), ...(period[col] ? { period: period[col] } : {}) };
  }
  return out;
}

/** Derived columns have no own provenance entry: cite the input column's dataset (metric shows the formula). */
const DERIVED_FROM: Record<string, string[]> = {
  net: ['births', 'active'],
  net_rate: ['births', 'active'],
  birth_rate: ['births', 'active'],
  death_rate: ['deaths', 'active'],
  density: ['active'],
  rel_density: ['active'],
  margin: ['gos_eur', 'turnover_eur'],
  avg_turn: ['turnover_eur'],
  turn_pc: ['turnover_eur'],
  labour_productivity: ['value_added_eur'],
  personnel_cost_per_employee: ['staff_cost_eur'],
};

export function metricValue(row: FactRow, key: string, srcMap: ReturnType<typeof expandSources>): MetricValue & { n?: number } {
  const def = METRICS[key]!;
  const value = toNum(row[key]);
  const flags = splitFlags(row.flags?.[def.col]);
  const reason = (row.reasons?.[def.col] as ReasonCode | undefined) ?? (value === null ? 'missing' : null);
  const src = srcMap[def.col] ?? (value !== null ? (DERIVED_FROM[def.col] ?? []).map((c) => srcMap[c]).find(Boolean) : undefined);
  const quality = reason === 'outlier' || reason === 'quarantine' ? 'excluded' : qualityFromFlags(flags, value !== null);
  return {
    value,
    unit: def.unit,
    quality,
    flags,
    reason: value === null ? reason : null,
    period: src?.period ?? (row.period === 'avg' ? '2021–2024' : row.period.replace('-', '–')),
    provenance: src ? { source: src.source, dataset: src.dataset, metric: def.code } : null,
    ...(src?.n !== undefined ? { n: src.n } : {}),
  };
}

export function marketRow(row: FactRow, keys: string[] = METRIC_KEYS) {
  const src = expandSources(row.sources ?? {});
  return { geo: row.geo, nace: row.nace, period: row.period, metrics: Object.fromEntries(keys.map((k) => [k, metricValue(row, k, src)])) };
}
export type MarketRow = ReturnType<typeof marketRow>;

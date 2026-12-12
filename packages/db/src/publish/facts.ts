import {
  AVERAGE_YEARS,
  DEFAULT_SCOPE,
  EU_AGGREGATE,
  LEGACY_SOURCE_ID,
  cagrPct,
  density,
  growthPct,
  marginPct,
  netRate,
  perCapita,
  ratePct,
  relDensity,
  sharePct,
  type ReasonCode,
} from '@atlas/domain';
import type { ObsIndex, Point } from './obs-index.ts';

export const FACT_COLUMNS = [
  'active', 'births', 'deaths', 'net', 'net_rate', 'birth_rate', 'death_rate', 'population', 'density', 'rel_density',
  'sbs_enterprises', 'turnover_eur', 'gos_eur', 'employed', 'employees', 'staff_cost_eur', 'value_added_eur', 'margin',
  'avg_turn', 'turn_pc', 'labour_productivity', 'personnel_cost_per_employee', 's1', 's3', 's5', 'real_growth', 'real_index',
  'size_share_ge250', 'digital_pct', 'business_barrier', 'cr4_employment',
] as const;
export type FactColumn = (typeof FACT_COLUMNS)[number];

export interface SourceRef {
  dataset: string;
  source: string;
  n?: number;
  period?: string;
}

export type FactRow = { geo: string; nace: string; period: string; flags: Record<string, string>; reasons: Record<string, ReasonCode>; sources: Record<string, SourceRef> } & Record<FactColumn, number | null>;

export interface PublishIssue {
  geo: string;
  nace: string | null;
  metric: string;
  period: string;
  raw: string | null;
  reason: ReasonCode;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export const QUALITY_RULE_VERSION = 'atlas-quality-v1';
const YEARS = [...AVERAGE_YEARS.map(String), '2025'];
const AVG = AVERAGE_YEARS.map(String);
const EXTENDED = { coverage: 'extended' };
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const hasBreak = (p: Point | undefined) => !!p && p.flags.includes('b');
const hasDef = (p: Point | undefined) => !!p && p.flags.includes('d');

function emptyRow(geo: string, nace: string, period: string): FactRow {
  const row = { geo, nace, period, flags: {}, reasons: {}, sources: {} } as FactRow;
  for (const c of FACT_COLUMNS) row[c] = null;
  return row;
}

/** Choose the preferred series (non-legacy first) for a metric/geo/class among several adjustments/dims. */
function pickSeries(ix: ObsIndex, metric: string, geo: string, cls: string | null): Map<string, Point> | undefined {
  let legacy: Map<string, Point> | undefined;
  for (const s of ix.series(metric, { geo })) {
    if (s.cls !== cls) continue;
    const anyPoint = s.points.values().next().value as Point | undefined;
    if (anyPoint && anyPoint.source !== LEGACY_SOURCE_ID) return s.points;
    legacy ??= s.points;
  }
  return legacy;
}

/** Growth from t0 to t1 is blocked by 'b' on any point in (t0, t1] or 'd' on either endpoint. */
function growthBlocked(points: Map<string, Point>, t0: number, t1: number): boolean {
  if (hasDef(points.get(String(t0))) || hasDef(points.get(String(t1)))) return true;
  for (let t = t0 + 1; t <= t1; t++) if (hasBreak(points.get(String(t)))) return true;
  return false;
}

export function buildFacts(ix: ObsIndex, opts: { eibWave?: string } = {}): { facts: FactRow[]; issues: PublishIssue[] } {
  const eibWave = opts.eibWave ?? String(DEFAULT_SCOPE.eibWave);
  const issues: PublishIssue[] = [];
  const pairs = new Map<string, { geo: string; nace: string }>();
  for (const m of ['bd.active', 'sbs.turnover', 'sbs.gor_pc', 'sbs.enterprises', 'bd.s3']) {
    for (const p of ix.pairs(m)) if (p.cls) pairs.set(`${p.geo}|${p.cls}`, { geo: p.geo, nace: p.cls });
  }

  const sbsPoint = (metric: string, geo: string, nace: string, y: string) => {
    const p = ix.get(metric, geo, nace, y);
    return p && p.value !== null ? p : ix.get(metric, geo, nace, y, EXTENDED);
  };

  const facts: FactRow[] = [];
  for (const { geo, nace } of pairs.values()) {
    const yearRows = new Map<string, FactRow>();
    const realSeries = pickSeries(ix, 'sts.real_index', geo, nace);
    const digitalSeries = pickSeries(ix, 'dig.dii_pct', geo, nace);

    for (const y of YEARS) {
      const row = emptyRow(geo, nace, y);
      const take = (col: FactColumn, p: Point | undefined): number | null => {
        if (!p) return null;
        if (p.flags.length) row.flags[col] = p.flags.join('');
        row.sources[col] = { dataset: p.dataset, source: p.source };
        if (p.quality === 'excluded' || p.value === null) return null;
        row[col] = p.value;
        return p.value;
      };
      const computed = (col: FactColumn, v: number | null, inputs: (number | null)[], from?: FactColumn[]) => {
        row[col] = v;
        if (v === null) row.reasons[col] = inputs.every(isNum) ? 'zero_denominator' : 'missing';
        const fl = new Set((from ?? []).flatMap((c) => (row.flags[c] ?? '').split('')).filter(Boolean));
        if (fl.size) row.flags[col] = [...fl].join('');
      };
      const issue = (metric: string, raw: string | null, reason: ReasonCode, message: string) =>
        issues.push({ geo, nace, metric, period: y, raw, reason, severity: 'warning', message });

      const active = take('active', ix.get('bd.active', geo, nace, y));
      const births = take('births', ix.get('bd.births', geo, nace, y));
      const deaths = take('deaths', ix.get('bd.deaths', geo, nace, y));
      const pop = take('population', ix.get('pop.total', geo, null, y));
      if (isNum(active) && ((isNum(births) && births > active) || (isNum(deaths) && deaths > active))) {
        for (const c of ['net_rate', 'birth_rate', 'death_rate'] as const) row.reasons[c] = 'quarantine';
        row.net = isNum(births) && isNum(deaths) ? births - deaths : null;
        issue('bd.rates', `${births ?? ''}/${deaths ?? ''} > ${active}`, 'quarantine', 'Births or deaths exceed active enterprises for the declared coverage');
      } else {
        computed('net', isNum(births) && isNum(deaths) ? births - deaths : null, [births, deaths], ['births', 'deaths']);
        computed('net_rate', netRate(births, deaths, active), [births, deaths, active], ['active', 'births', 'deaths']);
        computed('birth_rate', ratePct(births, active), [births, active], ['active', 'births']);
        computed('death_rate', ratePct(deaths, active), [deaths, active], ['active', 'deaths']);
      }
      computed('density', density(active, pop), [active, pop], ['active']);

      const ent = take('sbs_enterprises', sbsPoint('sbs.enterprises', geo, nace, y));
      const turnover = take('turnover_eur', sbsPoint('sbs.turnover', geo, nace, y));
      const gos = take('gos_eur', sbsPoint('sbs.gos', geo, nace, y));
      const employed = take('employed', sbsPoint('sbs.employed', geo, nace, y));
      const employees = take('employees', sbsPoint('sbs.employees', geo, nace, y));
      const staff = take('staff_cost_eur', sbsPoint('sbs.staff_cost', geo, nace, y));
      const va = take('value_added_eur', sbsPoint('sbs.value_added', geo, nace, y));

      const gorP = sbsPoint('sbs.gor_pc', geo, nace, y);
      const margin = gorP && isNum(gorP.value) ? gorP.value : marginPct(gos, turnover);
      if (gorP && isNum(gorP.value)) {
        row.sources.margin = { dataset: gorP.dataset, source: gorP.source };
        if (gorP.flags.length) row.flags.margin = gorP.flags.join('');
      }
      if (isNum(margin) && margin > 100) {
        row.reasons.margin = 'outlier';
        issue('margin', String(margin), 'outlier', 'Gross operating rate above 100% — excluded from comparable margin');
      } else computed('margin', margin, [gos, turnover], gorP?.value != null ? [] : ['gos_eur', 'turnover_eur']);

      computed('avg_turn', perCapita(turnover, ent), [turnover, ent], ['turnover_eur', 'sbs_enterprises']);
      computed('turn_pc', perCapita(turnover, pop), [turnover, pop], ['turnover_eur']);
      const lp = take('labour_productivity', sbsPoint('sbs.labour_productivity', geo, nace, y));
      if (lp === null) computed('labour_productivity', perCapita(va, employed), [va, employed], ['value_added_eur', 'employed']);
      computed('personnel_cost_per_employee', perCapita(staff, employees), [staff, employees], ['staff_cost_eur', 'employees']);

      for (const age of [1, 3, 5] as const) {
        const col = `s${age}` as FactColumn;
        const p = ix.get(`bd.s${age}`, geo, nace, y);
        if (!p) continue;
        row.sources[col] = { dataset: p.dataset, source: p.source };
        if (p.flags.length) row.flags[col] = p.flags.join('');
        if (p.value === null) {
          row.reasons[col] = 'missing';
        } else if (p.quality === 'excluded' || p.value < 0 || p.value > 100) {
          row.reasons[col] = 'outlier';
          issue(col, p.raw ?? String(p.value), 'outlier', `Survival rate ${p.value}% outside [0;100] — excluded from statistics and index`);
        } else row[col] = p.value;
      }

      if (realSeries) {
        const cur = realSeries.get(y);
        const prev = realSeries.get(String(Number(y) - 1));
        if (cur) {
          row.real_index = cur.value;
          row.sources.real_index = { dataset: cur.dataset, source: cur.source };
          if (cur.flags.length) row.flags.real_index = cur.flags.join('');
        }
        if (cur && prev && growthBlocked(realSeries, Number(y) - 1, Number(y))) row.reasons.real_growth = 'break';
        else computed('real_growth', growthPct(cur?.value, prev?.value), [cur?.value ?? null, prev?.value ?? null], ['real_index']);
        if (cur) row.sources.real_growth = { dataset: cur.dataset, source: cur.source };
      } else row.reasons.real_growth = 'missing';

      const ge = ix.get('sbs.size.turnover', geo, nace, y, { size: 'GE250' });
      const tot = ix.get('sbs.size.turnover', geo, nace, y, { size: 'TOTAL' });
      computed('size_share_ge250', sharePct(ge?.value, tot?.value), [ge?.value ?? null, tot?.value ?? null]);
      if (ge) row.sources.size_share_ge250 = { dataset: ge.dataset, source: ge.source };

      take('digital_pct', digitalSeries?.get(y));
      const eib = ix.get('eib.business', geo, null, eibWave);
      if (eib) {
        take('business_barrier', eib);
        row.sources.business_barrier = { dataset: eib.dataset, source: eib.source, period: eibWave };
      }
      if (geo === EU_AGGREGATE) take('cr4_employment', ix.get('conc.cr4_employment', geo, nace, y));
      yearRows.set(y, row);
      facts.push(row);
    }

    facts.push(buildAvgRow(geo, nace, yearRows, realSeries));
  }

  // Relative density vs EU aggregate for the same nace/period.
  const eu = new Map<string, number | null>();
  for (const f of facts) if (f.geo === EU_AGGREGATE) eu.set(`${f.nace}|${f.period}`, f.density);
  for (const f of facts) {
    const euD = eu.get(`${f.nace}|${f.period}`) ?? null;
    f.rel_density = relDensity(f.density, euD);
    if (f.rel_density === null) f.reasons.rel_density = isNum(f.density) && isNum(euD) ? 'zero_denominator' : 'missing';
  }
  return { facts, issues };
}

function buildAvgRow(geo: string, nace: string, years: Map<string, FactRow>, realSeries: Map<string, Point> | undefined): FactRow {
  const row = emptyRow(geo, nace, 'avg');
  const rows = AVG.map((y) => years.get(y)!);
  const union = (col: FactColumn) => {
    const s = new Set(rows.flatMap((r) => (r.flags[col] ?? '').split('')).filter(Boolean));
    if (s.size) row.flags[col] = [...s].join('');
  };
  const sum = (col: FactColumn): number | null => {
    let acc = 0;
    for (const r of rows) {
      const v = r[col];
      if (!isNum(v)) return null;
      acc += v;
    }
    return acc;
  };
  const anyReason = (col: FactColumn, reason: ReasonCode) => rows.some((r) => r.reasons[col] === reason);
  const set = (col: FactColumn, v: number | null, reason: ReasonCode = 'missing', flagCols: FactColumn[] = [col]) => {
    row[col] = v;
    if (v === null) row.reasons[col] = reason;
    flagCols.forEach(union);
    const src = rows.find((r) => r.sources[col])?.sources[col];
    if (src) row.sources[col] = { ...src };
  };

  const levels: FactColumn[] = ['active', 'births', 'deaths', 'population', 'sbs_enterprises', 'turnover_eur', 'gos_eur', 'employed', 'employees', 'staff_cost_eur', 'value_added_eur'];
  const sums: Partial<Record<FactColumn, number | null>> = {};
  for (const c of levels) {
    sums[c] = sum(c);
    set(c, sums[c] === null ? null : sums[c]! / AVG.length);
  }
  const S = (c: FactColumn) => sums[c] ?? null;

  if (anyReason('net_rate', 'quarantine')) {
    for (const c of ['net_rate', 'birth_rate', 'death_rate'] as const) row.reasons[c] = 'quarantine';
  } else {
    set('net', isNum(S('births')) && isNum(S('deaths')) ? (S('births')! - S('deaths')!) / AVG.length : null);
    set('net_rate', netRate(S('births'), S('deaths'), S('active')), 'missing', ['active', 'births', 'deaths']);
    set('birth_rate', ratePct(S('births'), S('active')), 'missing', ['active', 'births']);
    set('death_rate', ratePct(S('deaths'), S('active')), 'missing', ['active', 'deaths']);
  }
  set('density', density(S('active'), S('population')), 'missing', ['active']);
  const m = marginPct(S('gos_eur'), S('turnover_eur'));
  if (isNum(m) && m > 100) row.reasons.margin = 'outlier';
  else set('margin', m, 'missing', ['gos_eur', 'turnover_eur']);
  set('avg_turn', perCapita(S('turnover_eur'), S('sbs_enterprises')));
  set('turn_pc', perCapita(S('turnover_eur'), S('population')));
  set('labour_productivity', perCapita(S('value_added_eur'), S('employed')));
  set('personnel_cost_per_employee', perCapita(S('staff_cost_eur'), S('employees')));

  // Cohort rates, digital intensity, CR4: mean of available valid years, with n.
  for (const col of ['s1', 's3', 's5', 'digital_pct', 'cr4_employment', 'size_share_ge250'] as const) {
    const vals = rows.map((r) => r[col]).filter(isNum);
    set(col, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, rows.some((r) => r.reasons[col] === 'outlier') && !vals.length ? 'outlier' : 'missing');
    if (row.sources[col]) row.sources[col]!.n = vals.length;
  }
  set('business_barrier', rows[rows.length - 1]!.business_barrier);
  if (row.sources.business_barrier) row.sources.business_barrier.period = rows[rows.length - 1]!.sources.business_barrier?.period;

  if (realSeries) {
    const first = realSeries.get(AVG[0]!);
    const last = realSeries.get(AVG[AVG.length - 1]!);
    row.real_index = last?.value ?? null;
    if (growthBlocked(realSeries, Number(AVG[0]), Number(AVG[AVG.length - 1]))) row.reasons.real_growth = 'break';
    else set('real_growth', cagrPct(first?.value, last?.value, AVG.length - 1), 'missing', ['real_index']);
    if (last) row.sources.real_growth = { dataset: last.dataset, source: last.source };
  } else row.reasons.real_growth = 'missing';
  return row;
}

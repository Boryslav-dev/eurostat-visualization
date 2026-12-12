import { MONTHS_PER_YEAR, PER_1000 } from './constants.ts';
import type { Num, ScenarioParams, ScenarioResult } from './types.ts';

const ok = (v: Num | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

function div(a: Num | undefined, b: Num | undefined): Num {
  if (!ok(a) || !ok(b) || b === 0) return null;
  return a / b;
}

/** 100 × part / total */
export function sharePct(part: Num | undefined, total: Num | undefined): Num {
  const r = div(part, total);
  return r === null ? null : 100 * r;
}

/** births or deaths as % of active enterprises */
export const ratePct = sharePct;

export function netRate(births: Num | undefined, deaths: Num | undefined, active: Num | undefined): Num {
  if (!ok(births) || !ok(deaths)) return null;
  return sharePct(births - deaths, active);
}

export function density(active: Num | undefined, population: Num | undefined): Num {
  const r = div(active, population);
  return r === null ? null : PER_1000 * r;
}

export function relDensity(d: Num | undefined, euDensity: Num | undefined): Num {
  return sharePct(d, euDensity);
}

export function marginPct(gos: Num | undefined, turnover: Num | undefined): Num {
  return sharePct(gos, turnover);
}

export function survivalPct(survivors: Num | undefined, births: Num | undefined): Num {
  return sharePct(survivors, births);
}

export function perCapita(value: Num | undefined, population: Num | undefined): Num {
  return div(value, population);
}

export function growthPct(current: Num | undefined, previous: Num | undefined): Num {
  const r = div(current, previous);
  return r === null ? null : 100 * (r - 1);
}

/** Compound annual growth over `intervals` periods: 100 × ((last/first)^(1/n) − 1). */
export function cagrPct(first: Num | undefined, last: Num | undefined, intervals: number): Num {
  if (!ok(first) || !ok(last) || first <= 0 || last < 0 || !(intervals > 0)) return null;
  return 100 * (Math.pow(last / first, 1 / intervals) - 1);
}

export function avgMonthlyTurnover(turnoverEur: Num | undefined, enterprises: Num | undefined): Num {
  const r = div(turnoverEur, enterprises);
  return r === null ? null : r / MONTHS_PER_YEAR;
}

export interface SeasonalityRow {
  month: number;
  index: Num;
  n: number;
}

/**
 * For each complete year (12 non-null months): 100 × month / mean(year).
 * Then average per calendar month across available years.
 */
export function seasonality(monthly: Record<string, Num | undefined>, years: readonly number[]): SeasonalityRow[] {
  const sums = new Array<number>(12).fill(0);
  let n = 0;
  for (const y of years) {
    const vals: number[] = [];
    for (let m = 1; m <= 12; m++) {
      const v = monthly[`${y}-${String(m).padStart(2, '0')}`];
      if (!ok(v)) break;
      vals.push(v);
    }
    if (vals.length !== 12) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / 12;
    if (mean === 0) continue;
    vals.forEach((v, i) => (sums[i]! += (100 * v) / mean));
    n++;
  }
  return sums.map((s, i) => ({ month: i + 1, index: n > 0 ? s / n : null, n }));
}

export function scenario(p: ScenarioParams): ScenarioResult {
  const unitContribution = p.price - p.varcost;
  const profitAt = (q: number) => q * unitContribution - p.monthly;
  let breakEven: number | null;
  if (p.monthly <= 0) breakEven = 0;
  else if (unitContribution > 0) breakEven = Math.ceil(p.monthly / unitContribution);
  else breakEven = null;
  const needed = p.entry + p.buffer * p.monthly;
  return {
    unitContribution,
    revenue: p.volume * p.price,
    profit: profitAt(p.volume),
    breakEven,
    needed,
    free: p.capital - needed,
    profitAt,
  };
}

/** Statistical benchmark: q × price × sectorMargin / 100. */
export function benchmarkProfit(q: number, price: number, sectorMarginPct: Num | undefined): Num {
  if (!ok(sectorMarginPct)) return null;
  return (q * price * sectorMarginPct) / 100;
}

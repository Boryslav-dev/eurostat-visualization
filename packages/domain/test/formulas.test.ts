import { describe, expect, it } from 'vitest';
import {
  MODEL_DEFAULTS,
  benchmarkProfit,
  cagrPct,
  density,
  fmtEur,
  fmtPct,
  growthPct,
  marginPct,
  netRate,
  relDensity,
  scenario,
  seasonality,
  survivalPct,
} from '../src/index.ts';

describe('scenario (spec §5, acceptance §10)', () => {
  it('reproduces acceptance: price 60, varcost 30, monthly 1000, volume 100', () => {
    const s = scenario({ ...MODEL_DEFAULTS, price: 60, varcost: 30, monthly: 1000, volume: 100 });
    expect(s.breakEven).toBe(34);
    expect(s.profit).toBe(2000);
    expect(s.revenue).toBe(6000);
    expect(s.unitContribution).toBe(30);
    expect(s.profitAt(0)).toBe(-1000);
  });
  it('break-even is 0 when there are no fixed costs', () => {
    expect(scenario({ ...MODEL_DEFAULTS, monthly: 0 }).breakEven).toBe(0);
  });
  it('break-even is null when unit contribution is not positive and fixed costs > 0', () => {
    expect(scenario({ ...MODEL_DEFAULTS, price: 30, varcost: 30, monthly: 1 }).breakEven).toBeNull();
    expect(scenario({ ...MODEL_DEFAULTS, price: 20, varcost: 30, monthly: 1 }).breakEven).toBeNull();
  });
  it('capital: needed = entry + buffer × monthly; free = capital − needed', () => {
    const s = scenario(MODEL_DEFAULTS);
    expect(s.needed).toBe(1500 + 3 * 2500);
    expect(s.free).toBe(15000 - 9000);
  });
  it('benchmark profit ES/I56/2024 at 6000 € revenue = 615.60 €', () => {
    expect(benchmarkProfit(100, 60, 10.26)).toBeCloseTo(615.6, 10);
    expect(benchmarkProfit(100, 60, null)).toBeNull();
  });
});

describe('ratios', () => {
  it('netRate = 100 × (births − deaths) / active', () => {
    expect(netRate(29264, 26155, 263975)).toBeCloseTo(1.17776, 4);
  });
  it('null on zero denominator or null input — never 0', () => {
    expect(netRate(1, 1, 0)).toBeNull();
    expect(netRate(null, 1, 10)).toBeNull();
    expect(density(10, 0)).toBeNull();
    expect(marginPct(1, null)).toBeNull();
  });
  it('density per 1000 and relative density vs EU', () => {
    expect(density(263975, 48619695)).toBeCloseTo(5.4294, 3);
    expect(relDensity(5, 4)).toBe(125);
  });
  it('margin = GOS / turnover × 100', () => {
    expect(marginPct(7798.25e6, 75973.11e6)).toBeCloseTo(10.2645, 3);
  });
  it('survival = 100 × survivors / births', () => {
    expect(survivalPct(51, 100)).toBe(51);
  });
});

describe('growth', () => {
  it('nominal growth', () => {
    expect(growthPct(110, 100)).toBeCloseTo(10, 10);
  });
  it('CAGR 2021→2024 over three intervals', () => {
    expect(cagrPct(100, 129.6, 3)).toBeCloseTo(9.0272, 3);
    expect(cagrPct(0, 10, 3)).toBeNull();
    expect(cagrPct(100, 120, 0)).toBeNull();
  });
});

describe('seasonality', () => {
  const months = (y: number, f: (m: number) => number | null) =>
    Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${y}-${String(i + 1).padStart(2, '0')}`, f(i + 1)]));
  it('averages month/annual-average indices over complete years only', () => {
    const data = {
      ...months(2022, (m) => (m === 7 ? 200 : 100)),
      ...months(2023, (m) => (m === 7 ? 200 : 100)),
      ...months(2024, (m) => (m === 3 ? null : 100)),
    };
    const s = seasonality(data, [2022, 2023, 2024]);
    expect(s).toHaveLength(12);
    const july = s.find((r) => r.month === 7)!;
    expect(july.n).toBe(2);
    expect(july.index).toBeCloseTo((200 / (1300 / 12)) * 100, 6);
  });
  it('returns null indices when no year is complete', () => {
    const s = seasonality(months(2024, (m) => (m === 1 ? null : 5)), [2024]);
    expect(s.every((r) => r.index === null && r.n === 0)).toBe(true);
  });
});

describe('format', () => {
  it('null renders as dash, ru-RU separators', () => {
    expect(fmtPct(null)).toBe('—');
    expect(fmtPct(10.2645)).toBe('10,26%');
    expect(fmtEur(615.6, 2).replace(/\s/g, ' ')).toBe('615,60 €');
  });
});

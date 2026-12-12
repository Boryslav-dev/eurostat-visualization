import { describe, expect, it } from 'vitest';
import { ObsIndex, buildFacts, buildRegionFacts } from '../src/index.ts';

type Entry = readonly [metric: string, geo: string, cls: string | null, period: string, value: number | null, flags?: string, extra?: { dims?: Record<string, string>; quality?: 'excluded' }];
function idx(entries: readonly Entry[]) {
  const ix = new ObsIndex();
  for (const [metric, geo, cls, period, value, flags = '', extra = {}] of entries) {
    ix.add({ metric, geo, cls, period, value, flags: flags.split('').filter(Boolean), quality: extra.quality ?? 'published', dataset: 'test', source: 'test', raw: value === null ? null : String(value), adjustment: null, dims: extra.dims ?? {} });
  }
  return ix;
}

const years = ['2021', '2022', '2023', '2024'];
const demo = (geo: string, nace: string, skip?: string): Entry[] =>
  years.flatMap((y) =>
    y === skip
      ? []
      : ([
          ['bd.active', geo, nace, y, 1000],
          ['bd.births', geo, nace, y, 100],
          ['bd.deaths', geo, nace, y, 80],
          ['pop.total', geo, null, y, 100_000],
        ] as Entry[]),
  );

describe('buildFacts', () => {
  it('avg with one missing year → flow-based rates null with reason missing', () => {
    const { facts } = buildFacts(idx([...demo('ES', 'I56', '2023')]));
    const avg = facts.find((f) => f.geo === 'ES' && f.nace === 'I56' && f.period === 'avg')!;
    expect(avg.net_rate).toBeNull();
    expect(avg.reasons.net_rate).toBe('missing');
    const y24 = facts.find((f) => f.geo === 'ES' && f.nace === 'I56' && f.period === '2024')!;
    expect(y24.net_rate).toBeCloseTo(2, 10);
    expect(y24.density).toBeCloseTo(10, 10);
  });

  it('avg margin = Σgos / Σturnover (not mean of yearly margins)', () => {
    const ix = idx([
      ...demo('ES', 'I56'),
      ['sbs.gos', 'ES', 'I56', '2021', 10], ['sbs.turnover', 'ES', 'I56', '2021', 100],
      ['sbs.gos', 'ES', 'I56', '2022', 10], ['sbs.turnover', 'ES', 'I56', '2022', 100],
      ['sbs.gos', 'ES', 'I56', '2023', 10], ['sbs.turnover', 'ES', 'I56', '2023', 100],
      ['sbs.gos', 'ES', 'I56', '2024', 90], ['sbs.turnover', 'ES', 'I56', '2024', 300],
    ]);
    const avg = buildFacts(ix).facts.find((f) => f.period === 'avg')!;
    expect(avg.margin).toBeCloseTo((120 / 600) * 100, 10);
  });

  it('prefers the official GOR for a single year', () => {
    const ix = idx([...demo('ES', 'I56'), ['sbs.gor_pc', 'ES', 'I56', '2024', 10.26], ['sbs.gos', 'ES', 'I56', '2024', 1], ['sbs.turnover', 'ES', 'I56', '2024', 3]]);
    expect(buildFacts(ix).facts.find((f) => f.period === '2024')!.margin).toBe(10.26);
  });

  it('GOR > 100 excluded from comparable margin with outlier issue', () => {
    const ix = idx([...demo('ES', 'K64'), ['sbs.gor_pc', 'ES', 'K64', '2024', 140]]);
    const r = buildFacts(ix);
    const f = r.facts.find((x) => x.period === '2024')!;
    expect(f.margin).toBeNull();
    expect(f.reasons.margin).toBe('outlier');
    expect(r.issues.some((i) => i.metric === 'margin' && i.reason === 'outlier' && i.raw === '140')).toBe(true);
  });

  it('survival outside [0;100] is excluded and reported', () => {
    const ix = idx([...demo('DK', 'K'), ['bd.s3', 'DK', 'K', '2024', 113.27, '', { quality: 'excluded' }], ['bd.s1', 'DK', 'K', '2024', 60]]);
    const r = buildFacts(ix);
    const f = r.facts.find((x) => x.period === '2024')!;
    expect(f.s3).toBeNull();
    expect(f.reasons.s3).toBe('outlier');
    expect(f.s1).toBe(60);
    expect(r.issues.some((i) => i.metric === 's3' && i.raw === '113.27')).toBe(true);
  });

  it('births or deaths above active → rates quarantined', () => {
    const ix = idx([['bd.active', 'NO', 'K64', '2022', 1], ['bd.births', 'NO', 'K64', '2022', 2], ['bd.deaths', 'NO', 'K64', '2022', 0]]);
    const r = buildFacts(ix);
    const f = r.facts.find((x) => x.period === '2022')!;
    expect(f.net_rate).toBeNull();
    expect(f.reasons.net_rate).toBe('quarantine');
    expect(r.issues.some((i) => i.reason === 'quarantine')).toBe(true);
  });

  it('real growth blocked across a series break, fine elsewhere; avg CAGR blocked by any break', () => {
    const ix = idx([
      ...demo('ES', 'I56'),
      ['sts.real_index', 'ES', 'I56', '2021', 100], ['sts.real_index', 'ES', 'I56', '2022', 110, 'b'],
      ['sts.real_index', 'ES', 'I56', '2023', 121], ['sts.real_index', 'ES', 'I56', '2024', 133.1],
    ]);
    const facts = buildFacts(ix).facts;
    const at = (p: string) => facts.find((f) => f.period === p)!;
    expect(at('2022').real_growth).toBeNull();
    expect(at('2022').reasons.real_growth).toBe('break');
    expect(at('2023').real_growth).toBeCloseTo(10, 6); // both points after the break are comparable
    expect(at('2024').real_growth).toBeCloseTo(10, 6);
    expect(at('avg').real_growth).toBeNull();
    expect(at('avg').reasons.real_growth).toBe('break');
  });

  it('relative density vs EU27_2020 for the same nace/period', () => {
    const ix = idx([...demo('ES', 'I56'), ...demo('EU27_2020', 'I56').map((e): Entry => (e[0] === 'bd.active' ? [e[0], e[1], e[2], e[3], 500] : e))]);
    const f = buildFacts(ix).facts.find((x) => x.geo === 'ES' && x.period === '2024')!;
    expect(f.rel_density).toBeCloseTo(200, 10);
  });

  it('never turns missing into zero', () => {
    const f = buildFacts(idx([['bd.active', 'ES', 'I56', '2024', 10]])).facts.find((x) => x.period === '2024')!;
    expect(f.births).toBeNull();
    expect(f.net_rate).toBeNull();
    expect(f.margin).toBeNull();
  });
});

describe('buildRegionFacts', () => {
  it('computes regional rates and density, excluding survival > 100', () => {
    const ix = idx([
      ['reg.active', 'ES300', 'I', '2024', 1000], ['reg.births', 'ES300', 'I', '2024', 120], ['reg.deaths', 'ES300', 'I', '2024', 100],
      ['reg.s3', 'ES300', 'I', '2024', 140], ['pop.region', 'ES300', null, '2024', 50_000],
    ]);
    const r = buildRegionFacts(ix);
    const f = r.facts.find((x) => x.nuts === 'ES300' && x.period === '2024')!;
    expect(f.country).toBe('ES');
    expect(f.net_rate).toBeCloseTo(2, 10);
    expect(f.density).toBeCloseTo(20, 10);
    expect(f.s3).toBeNull();
    expect(r.issues).toHaveLength(1);
  });
});

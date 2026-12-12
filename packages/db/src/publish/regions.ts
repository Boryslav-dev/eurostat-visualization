import { AVERAGE_YEARS, density, netRate, ratePct, type ReasonCode } from '@atlas/domain';
import type { ObsIndex } from './obs-index.ts';
import type { PublishIssue } from './facts.ts';

export interface RegionFactRow {
  nuts: string;
  country: string;
  region_group: string;
  period: string;
  active: number | null;
  births: number | null;
  deaths: number | null;
  net_rate: number | null;
  birth_rate: number | null;
  death_rate: number | null;
  s3: number | null;
  population: number | null;
  density: number | null;
  flags: Record<string, string>;
  reasons: Record<string, ReasonCode>;
}

const YEARS = [...AVERAGE_YEARS.map(String), '2025'];
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function nutsCountry(nuts: string): string {
  const cc = nuts.slice(0, 2);
  return cc === 'UK' ? 'GB' : cc === 'EL' ? 'GR' : cc;
}

export function buildRegionFacts(ix: ObsIndex): { facts: RegionFactRow[]; issues: PublishIssue[] } {
  const facts: RegionFactRow[] = [];
  const issues: PublishIssue[] = [];
  for (const { geo: nuts, cls: group } of ix.pairs('reg.active')) {
    if (!group) continue;
    const rows: RegionFactRow[] = [];
    for (const y of YEARS) {
      const get = (m: string, cls: string | null = group) => ix.get(m, nuts, cls, y);
      const a = get('reg.active'), b = get('reg.births'), d = get('reg.deaths'), s = get('reg.s3'), p = get('pop.region', null);
      if (!a && !b && !d && !s) continue;
      const row: RegionFactRow = {
        nuts, country: nutsCountry(nuts), region_group: group, period: y,
        active: a?.value ?? null, births: b?.value ?? null, deaths: d?.value ?? null,
        net_rate: null, birth_rate: null, death_rate: null, s3: null,
        population: p?.value ?? null, density: null, flags: {}, reasons: {},
      };
      const fl = [...new Set([a, b, d].flatMap((x) => x?.flags ?? []))].join('');
      if (fl) row.flags.demography = fl;
      if (isNum(row.active) && ((isNum(row.births) && row.births > row.active) || (isNum(row.deaths) && row.deaths > row.active))) {
        row.reasons.net_rate = row.reasons.birth_rate = row.reasons.death_rate = 'quarantine';
        issues.push({ geo: nuts, nace: group, metric: 'reg.rates', period: y, raw: `${row.births}/${row.deaths} > ${row.active}`, reason: 'quarantine', severity: 'warning', message: 'Regional births/deaths exceed active enterprises' });
      } else {
        row.net_rate = netRate(row.births, row.deaths, row.active);
        row.birth_rate = ratePct(row.births, row.active);
        row.death_rate = ratePct(row.deaths, row.active);
        if (row.net_rate === null) row.reasons.net_rate = 'missing';
      }
      row.density = density(row.active, row.population);
      if (row.density === null) row.reasons.density = 'missing';
      if (s && isNum(s.value)) {
        if (s.quality === 'excluded' || s.value < 0 || s.value > 100) {
          row.reasons.s3 = 'outlier';
          issues.push({ geo: nuts, nace: group, metric: 's3', period: y, raw: s.raw ?? String(s.value), reason: 'outlier', severity: 'warning', message: 'Regional survival rate outside [0;100]' });
        } else row.s3 = s.value;
        if (s.flags.length) row.flags.s3 = s.flags.join('');
      } else row.reasons.s3 = 'missing';
      rows.push(row);
      facts.push(row);
    }
    const avgRows = AVERAGE_YEARS.map((y) => rows.find((r) => r.period === String(y)));
    const sum = (k: 'active' | 'births' | 'deaths' | 'population') =>
      avgRows.every((r) => r && isNum(r[k])) ? avgRows.reduce((acc, r) => acc + (r![k] as number), 0) : null;
    const A = sum('active'), B = sum('births'), D = sum('deaths'), P = sum('population');
    const s3s = avgRows.map((r) => r?.s3).filter(isNum);
    const quarantined = avgRows.some((r) => r?.reasons.net_rate === 'quarantine');
    const avg: RegionFactRow = {
      nuts, country: nutsCountry(nuts), region_group: group, period: 'avg',
      active: A === null ? null : A / 4, births: B === null ? null : B / 4, deaths: D === null ? null : D / 4,
      net_rate: quarantined ? null : netRate(B, D, A), birth_rate: quarantined ? null : ratePct(B, A), death_rate: quarantined ? null : ratePct(D, A),
      s3: s3s.length ? s3s.reduce((x, y) => x + y, 0) / s3s.length : null,
      population: P === null ? null : P / 4, density: density(A, P), flags: {}, reasons: {},
    };
    if (avg.net_rate === null) avg.reasons.net_rate = quarantined ? 'quarantine' : 'missing';
    if (avg.s3 === null) avg.reasons.s3 = 'missing';
    facts.push(avg);
  }
  return { facts, issues };
}

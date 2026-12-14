import { createRoute, z } from '@hono/zod-openapi';
import { COUNTRY_CODES, EU_AGGREGATE } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { loadPoints, toPoint, type PointRec } from '../repo/points.ts';
import { marketSource, parseRange } from '../repo/range.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, ScopeQuery, SnapshotLoose } from '../schemas.ts';
import { comparisonGeos, parseCompare, parseGeo, parseNace, parsePeriod } from '../scope.ts';

const ALL_GEOS = [...COUNTRY_CODES.filter((g) => g !== 'GB'), EU_AGGREGATE];
const section = (nace: string) => (/^[A-Z]/.test(nace) && !nace.includes('-') ? nace[0]! : null);

/** Registrations/bankruptcies are published for broad NACE groups only. */
export function rbGroup(nace: string): { code: string; label: string; exact: boolean } {
  const s = section(nace);
  const map: Record<string, [string, string]> = {
    B: ['B-E', 'Промышленность (B–E)'], C: ['B-E', 'Промышленность (B–E)'], D: ['B-E', 'Промышленность (B–E)'], E: ['B-E', 'Промышленность (B–E)'],
    F: ['F', 'Строительство (F)'], G: ['G', 'Торговля (G)'], H: ['H', 'Транспорт и склады (H)'], I: ['I', 'Гостиницы и общепит (I)'], J: ['J', 'Информация и связь (J)'],
    K: ['K-N', 'Финансы, недвижимость, проф. и адм. услуги (K–N)'], L: ['K-N', 'Финансы, недвижимость, проф. и адм. услуги (K–N)'], M: ['K-N', 'Финансы, недвижимость, проф. и адм. услуги (K–N)'], N: ['K-N', 'Финансы, недвижимость, проф. и адм. услуги (K–N)'],
    P: ['P-S_X_S94', 'Образование, здоровье, досуг, прочие услуги (P–S)'], Q: ['P-S_X_S94', 'Образование, здоровье, досуг, прочие услуги (P–S)'], R: ['P-S_X_S94', 'Образование, здоровье, досуг, прочие услуги (P–S)'], S: ['P-S_X_S94', 'Образование, здоровье, досуг, прочие услуги (P–S)'],
  };
  const m = s ? map[s] : undefined;
  return m ? { code: m[0], label: m[1], exact: nace === m[0] } : { code: 'B-S_X_O_S94', label: 'Вся рыночная экономика', exact: nace === 'B-S_X_O_S94' };
}

/** Consumer price index that best matches the industry's own selling prices; general HICP otherwise (labelled). */
export function priceIndexFor(nace: string): { code: string; label: string; exact: boolean } {
  const rules: [RegExp, string, string][] = [
    [/^I56/, 'CP1111', 'Цены ресторанов и кафе (HICP CP1111)'],
    [/^I55/, 'CP112', 'Цены гостиниц (HICP CP112)'],
    [/^S96/, 'CP1211', 'Цены парикмахерских и салонов (HICP CP1211)'],
    [/^H49/, 'CP0732', 'Цены пассажирских автоперевозок (HICP CP0732)'],
    [/^N79/, 'CP096', 'Цены турпакетов (HICP CP096)'],
    [/^G47(1|2)|^C1[01]/, 'CP01', 'Цены продуктов питания (HICP CP01)'],
  ];
  const r = rules.find(([re]) => re.test(nace));
  return r ? { code: r[1], label: r[2], exact: true } : { code: 'CP00', label: 'Общая инфляция (HICP CP00) — отраслевого индекса цен нет', exact: false };
}

const lciCode = (nace: string) => section(nace) ?? 'B-S';

const yoy = (pts: PointRec[], lag: number) => {
  const byP = new Map(pts.map((p) => [p.period, p.value]));
  const last = [...pts].reverse().find((p) => p.value !== null);
  if (!last) return { period: null, value: null };
  const i = pts.findIndex((p) => p.period === last.period);
  const prevPeriod = pts[i - lag]?.period;
  const prev = prevPeriod ? byP.get(prevPeriod) : null;
  return { period: last.period, value: prev ? 100 * (last.value! / prev - 1) : null };
};

/** Rebase an annual series to 2021 = 100; null when 2021 is missing (no substitution). */
const rebase = (pts: { period: string; value: number | null }[]) => {
  const b = pts.find((p) => p.period === '2021')?.value;
  return pts.map((p) => ({ period: p.period, value: b && p.value !== null ? (100 * p.value) / b : null }));
};

/** Semester prices → annual mean only when both semesters exist. */
const annualFromSemesters = (pts: PointRec[]) => {
  const by = new Map<string, number[]>();
  for (const p of pts) if (p.value !== null) by.set(p.period.slice(0, 4), [...(by.get(p.period.slice(0, 4)) ?? []), p.value]);
  return [...by.entries()].sort().map(([y, v]) => ({ period: y, value: v.length === 2 ? (v[0]! + v[1]!) / 2 : null }));
};

type Pool = Deps['pool'];

/** Pulse data for the industry's NACE group: per-geo series picker + YoY table (same quarter, unadjusted preferred). */
export async function pulseData(pool: Pool, snapshotId: string, nace: string) {
  const g = rbGroup(nace);
  const kinds = ['pulse.registrations:SCA', 'pulse.registrations:NSA', 'pulse.bankruptcies:SCA', 'pulse.bankruptcies:NSA'];
  const recs = await loadPoints(pool, snapshotId, { kinds, geos: ALL_GEOS, codes: [g.code] });
  const pick = (geoCode: string, metric: string, pref: string[]) => {
    for (const a of pref) {
      const pts = recs.filter((p) => p.geo === geoCode && p.kind === `${metric}:${a}`);
      if (pts.some((p) => p.value !== null)) return { adjustment: a, points: pts };
    }
    return { adjustment: null as string | null, points: [] as PointRec[] };
  };
  const table = ALL_GEOS.map((x) => {
    const reg = yoy(pick(x, 'pulse.registrations', ['NSA', 'SCA']).points, 4);
    const bkr = yoy(pick(x, 'pulse.bankruptcies', ['NSA', 'SCA']).points, 4);
    return { geo: x, period: reg.period ?? bkr.period, regPeriod: reg.period, bkrPeriod: bkr.period, regYoY: reg.value, bkrYoY: bkr.value };
  }).filter((t) => t.period);
  return { group: g, pick, table };
}

/** Margin pressure inputs rebased to 2021 = 100, plus the latest-common-year table. */
export async function costsData(pool: Pool, snapshotId: string, nace: string) {
  const price = priceIndexFor(nace);
  const lci = lciCode(nace);
  const [prices, labour, elec] = await Promise.all([
    loadPoints(pool, snapshotId, { kinds: ['price.hicp'], geos: ALL_GEOS, codes: [price.code] }),
    loadPoints(pool, snapshotId, { kinds: ['cost.labour_index'], geos: ALL_GEOS, codes: [lci] }),
    loadPoints(pool, snapshotId, { kinds: ['cost.electricity'], geos: ALL_GEOS, codes: ['MWH20-499'] }),
  ]);
  const of = (recs: PointRec[], x: string) => recs.filter((p) => p.geo === x);
  const build = (x: string) => {
    const p = rebase(of(prices, x).map((r) => ({ period: r.period, value: r.value })));
    const l = rebase(of(labour, x).map((r) => ({ period: r.period, value: r.value })));
    const e = rebase(annualFromSemesters(of(elec, x)));
    return { geo: x, price: p, labour: l, electricity: e, electricityEurKwh: of(elec, x).map(toPoint) };
  };
  const table = ALL_GEOS.map((x) => {
    const s = build(x);
    const years = s.price.filter((p) => p.value !== null && s.labour.some((l) => l.period === p.period && l.value !== null)).map((p) => p.period);
    const year = years.at(-1) ?? null;
    const at = (arr: { period: string; value: number | null }[]) => (year ? (arr.find((v) => v.period === year)?.value ?? null) : null);
    const pr = at(s.price);
    const lb = at(s.labour);
    return { geo: x, year, price: pr, labour: lb, electricity: at(s.electricity), pressure: pr !== null && lb !== null ? lb - pr : null };
  }).filter((t) => t.year);
  return { price, lci, build, table, electricity: elec };
}

/** Risk factors: direction +1 = higher value is riskier. Weights sum to 100. */
export const RISK_FACTORS = [
  { key: 'deathRate', label: 'Доля закрытий', dir: 1, weight: 20 },
  { key: 's3', label: 'Выживаемость 3 года', dir: -1, weight: 20 },
  { key: 'margin', label: 'Маржа', dir: -1, weight: 15 },
  { key: 'bkrYoY', label: 'Банкротства, г/г', dir: 1, weight: 15 },
  { key: 'netRate', label: 'Чистый баланс', dir: -1, weight: 10 },
  { key: 'pressure', label: 'Давление на маржу', dir: 1, weight: 10 },
  { key: 'volatility', label: 'Волатильность реального роста', dir: 1, weight: 10 },
] as const;
const MIN_PEERS = 4;
const MIN_COVERAGE = 60;

type FactorValues = Record<string, number | null>;
type PulseD = Awaited<ReturnType<typeof pulseData>>;
type CostsD = Awaited<ReturnType<typeof costsData>>;
const memo = <T>(m: Map<string, Promise<T>>, k: string, f: () => Promise<T>) => {
  if (!m.has(k)) m.set(k, f());
  return m.get(k)!;
};

/** Facts and growth volatility for the risk factors, nace → geo → values. */
async function loadRiskBase(pool: Pool, snapshotId: string, period: string, naces: string[] | null) {
  const [facts, vol] = await Promise.all([
    pool.query<{ nace: string; geo: string; deathRate: number | null; s3: number | null; margin: number | null; netRate: number | null }>(
      `SELECT nace, geo, death_rate::float8 AS "deathRate", s3::float8 AS s3, margin::float8 AS margin, net_rate::float8 AS "netRate"
       FROM ${marketSource(period)} ${naces ? 'WHERE nace = ANY($2)' : ''}`,
      naces ? [snapshotId, naces] : [snapshotId],
    ),
    pool.query<{ nace: string; geo: string; volatility: number | null; n: number }>(
      `SELECT nace, geo, stddev_samp(real_growth)::float8 AS volatility, count(real_growth)::int AS n FROM market_facts
       WHERE snapshot_id = $1 AND period ~ '^[0-9]{4}$' AND real_growth IS NOT NULL ${naces ? 'AND nace = ANY($2)' : ''} GROUP BY nace, geo`,
      naces ? [snapshotId, naces] : [snapshotId],
    ),
  ]);
  const base = new Map<string, Map<string, FactorValues>>();
  const at = (nace: string, geo: string) => {
    if (!base.has(nace)) base.set(nace, new Map(ALL_GEOS.map((g) => [g, {} as FactorValues])));
    return base.get(nace)!.get(geo);
  };
  for (const f of facts.rows) Object.assign(at(f.nace, f.geo) ?? {}, { deathRate: f.deathRate, s3: f.s3, margin: f.margin, netRate: f.netRate });
  for (const v of vol.rows) if (v.n >= 3) Object.assign(at(v.nace, v.geo) ?? {}, { volatility: v.volatility });
  return base;
}

/** Bankruptcies of a calendar year vs the previous one, from four unadjusted quarters each (no partial years). */
function annualBkrYoY(pulse: PulseD, geo: string, year: string) {
  const pts = pulse.pick(geo, 'pulse.bankruptcies', ['NSA', 'SCA']).points;
  const sum = (y: string) => {
    const v = pts.filter((p) => p.period.startsWith(`${y}-Q`) && p.value !== null);
    return v.length === 4 ? v.reduce((a, p) => a + p.value!, 0) : null;
  };
  const cur = sum(year);
  const prev = sum(String(Number(year) - 1));
  return cur !== null && prev ? 100 * (cur / prev - 1) : null;
}

/** Labour-cost growth minus price growth since 2021 at a given year; 2021 itself is the base (always 0) → null. */
function pressureAt(costs: CostsD, geo: string, year: string) {
  if (year <= '2021') return null;
  const s = costs.build(geo);
  const p = s.price.find((x) => x.period === year)?.value ?? null;
  const l = s.labour.find((x) => x.period === year)?.value ?? null;
  return p !== null && l !== null ? l - p : null;
}

/** Fill pulse/cost factors: latest data by default, or the given calendar year (history mode). */
function withDynamic(raw: Map<string, FactorValues>, pulse: PulseD, costs: CostsD, year?: string) {
  for (const g of ALL_GEOS) {
    const r = raw.get(g)!;
    if (year) {
      r.bkrYoY = annualBkrYoY(pulse, g, year);
      r.pressure = pressureAt(costs, g, year);
    } else {
      r.bkrYoY = pulse.table.find((t) => t.geo === g)?.bkrYoY ?? null;
      r.pressure = costs.table.find((t) => t.geo === g)?.pressure ?? null;
    }
  }
  return raw;
}

function scoreRisk(raw: Map<string, FactorValues>) {
  const countries = ALL_GEOS.filter((g) => g !== EU_AGGREGATE);
  // Risk percentile: share of countries that are less risky on this factor (ties count half). EU is placed on the country scale.
  const pct = (key: string, dir: number, v: number) => {
    const peers = countries.map((g) => raw.get(g)?.[key]).filter((x): x is number => x !== null && x !== undefined);
    if (peers.length < MIN_PEERS) return null;
    const risk = (x: number) => dir * x;
    const less = peers.filter((x) => risk(x) < risk(v)).length;
    const ties = peers.filter((x) => risk(x) === risk(v)).length;
    return (100 * (less + 0.5 * Math.max(0, ties - 1))) / Math.max(1, peers.length - 1);
  };
  return ALL_GEOS.map((geo) => {
    const r = raw.get(geo) ?? {};
    const factors = RISK_FACTORS.map((f) => {
      const value = r[f.key] ?? null;
      return { key: f.key, value, percentile: value === null ? null : pct(f.key, f.dir, value), weight: f.weight };
    });
    const used = factors.filter((f) => f.percentile !== null);
    const coverage = used.reduce((s, f) => s + f.weight, 0);
    const score = coverage >= MIN_COVERAGE ? used.reduce((s, f) => s + f.weight * f.percentile!, 0) / coverage : null;
    const level: 'low' | 'medium' | 'high' | null = score === null ? null : score < 35 ? 'low' : score > 65 ? 'high' : 'medium';
    return { geo, score, level, coverage, factors };
  });
}

const emptyRaw = () => new Map(ALL_GEOS.map((g) => [g, {} as FactorValues]));

export async function riskData(pool: Pool, snapshotId: string, nace: string, period: string) {
  const [base, pulse, costs] = await Promise.all([loadRiskBase(pool, snapshotId, period, [nace]), pulseData(pool, snapshotId, nace), costsData(pool, snapshotId, nace)]);
  const rows = scoreRisk(withDynamic(base.get(nace) ?? emptyRaw(), pulse, costs));
  return { rows, pulseGroup: pulse.group, priceIndex: costs.price, pulse, costs };
}

export const RISK_YEARS = ['2021', '2022', '2023', '2024'];

/** Risk by calendar year: annual bankruptcies and pressure of that year; volatility is structural (all years). */
export async function riskHistory(pool: Pool, snapshotId: string, nace: string, pulse: PulseD, costs: CostsD) {
  const bases = await Promise.all(RISK_YEARS.map((y) => loadRiskBase(pool, snapshotId, y, [nace])));
  return RISK_YEARS.map((year, i) => ({ year, rows: scoreRisk(withDynamic(bases[i]!.get(nace) ?? emptyRaw(), pulse, costs, year)) }));
}

/** Risk score of every industry in one country (percentiles are still across countries, per industry). */
export async function riskSectors(pool: Pool, snapshotId: string, geo: string, period: string) {
  return (await riskSectorsAll(pool, snapshotId, period, geo)).map(({ geo: _g, ...r }) => r);
}

/** Risk per industry for every country (or one, when `only` is set): the score is relative across countries either way. */
export async function riskSectorsAll(pool: Pool, snapshotId: string, period: string, only?: string) {
  const base = await loadRiskBase(pool, snapshotId, period, null);
  const pulses = new Map<string, Promise<PulseD>>();
  const costsM = new Map<string, Promise<CostsD>>();
  const naces = [...base.keys()];
  const inputs = await Promise.all(
    naces.map((n) =>
      Promise.all([
        memo(pulses, rbGroup(n).code, () => pulseData(pool, snapshotId, n)),
        memo(costsM, `${priceIndexFor(n).code}|${lciCode(n)}`, () => costsData(pool, snapshotId, n)),
      ]),
    ),
  );
  return naces.flatMap((n, i) => {
    const [pulse, costs] = inputs[i]!;
    return scoreRisk(withDynamic(base.get(n)!, pulse, costs))
      .filter((r) => (only ? r.geo === only : true))
      .map((row) => ({ geo: row.geo, nace: n, score: row.score, level: row.level, coverage: row.coverage }));
  });
}

export function insightRoutes({ pool }: Deps) {
  const r = newRouter();

  r.openapi(
    createRoute({ method: 'get', path: '/pulse', tags: ['Рынки'], summary: 'Пульс рынка: квартальные индексы регистраций и банкротств (sts_rb_q, 2021=100)', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const geos = comparisonGeos({ geo, compare: parseCompare(q.compare, cat) });
      const { group: g, pick, table } = await pulseData(pool, cat.snapshotId, nace);
      const series = geos.map((x) => {
        const reg = pick(x, 'pulse.registrations', ['SCA', 'NSA']);
        const bkr = pick(x, 'pulse.bankruptcies', ['SCA', 'NSA']);
        return { geo: x, registrations: { adjustment: reg.adjustment, points: reg.points.map(toPoint) }, bankruptcies: { adjustment: bkr.adjustment, points: bkr.points.map(toPoint) } };
      });
      return c.json({ snapshotId: cat.snapshotId, geo, nace, group: g, base: '2021=100', dataset: 'sts_rb_q', series, table }, 200);
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/costs', tags: ['Среда'], summary: 'Давление на маржу: цены отрасли против стоимости труда и электроэнергии, 2021=100', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const geos = comparisonGeos({ geo, compare: parseCompare(q.compare, cat) });
      const { price, lci, build, table } = await costsData(pool, cat.snapshotId, nace);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          nace,
          priceIndex: price,
          labourIndex: { code: lci, label: `Индекс стоимости труда, секция ${lci} (lc_lci_r2_a)` },
          electricity: { band: 'MWH20-499', label: 'Электроэнергия для бизнеса, 20–499 МВт·ч в год, без НДС (nrg_pc_205)' },
          base: '2021=100',
          series: geos.map(build),
          table,
          note: 'Давление на маржу = рост стоимости труда − рост цен отрасли с 2021 года, в процентных пунктах. Плюс — издержки растут быстрее цен.',
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/market-size', tags: ['Рынки'], summary: 'Размер рынка с учётом покупательной способности (prc_ppp_ind)', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const nace = parseNace(q.nace, cat);
      const period = parsePeriod(q.period);
      const m = /^(\d{4})-(\d{4})$/.exec(period);
      const years = m ? Number(m[2]) - Number(m[1]) + 1 : 1;
      const endYear = m ? m[2]! : period === 'avg' ? '2024' : period;
      const [facts, ppp] = await Promise.all([
        pool.query<{ geo: string; turnover: number | null; population: number | null }>(
          `SELECT geo, turnover_eur::float8 AS turnover, population::float8 AS population FROM ${marketSource(period)} WHERE nace = $2`,
          [cat.snapshotId, nace],
        ),
        loadPoints(pool, cat.snapshotId, { kinds: ['ppp.pli', 'ppp.volume_pc'], geos: ALL_GEOS, codes: ['GDP', 'A01'] }),
      ]);
      // Price levels are published with a lag: use the period's end year, else the latest earlier year (labelled).
      const pppAt = (geo: string, kind: string, code: string) => {
        const pts = ppp.filter((p) => p.geo === geo && p.kind === kind && p.code === code && p.value !== null && p.period <= endYear).sort((a, b) => a.period.localeCompare(b.period));
        const last = pts.at(-1);
        return last ? { value: last.value, period: last.period } : { value: null, period: null };
      };
      const rows = facts.rows.map((f) => {
        const pliAic = pppAt(f.geo, 'ppp.pli', 'A01');
        const turnoverYear = f.turnover === null ? null : f.turnover / years;
        const turnPc = turnoverYear !== null && f.population ? turnoverYear / f.population : null;
        return {
          geo: f.geo,
          turnover: turnoverYear,
          population: f.population,
          turnPc,
          pli: pliAic.value,
          turnPcPps: turnPc !== null && pliAic.value ? turnPc / (pliAic.value / 100) : null,
          gdpPcPps: pppAt(f.geo, 'ppp.volume_pc', 'GDP').value,
          aicPcPps: pppAt(f.geo, 'ppp.volume_pc', 'A01').value,
          pppYear: pliAic.period,
        };
      });
      return c.json(
        {
          snapshotId: cat.snapshotId,
          nace,
          period,
          perYear: years > 1,
          rows,
          note: 'Оборот на жителя в ППС = оборот на жителя (EUR) / (уровень цен потребления / 100). Уровень цен и объёмы на жителя — EU-27 = 100, prc_ppp_ind.',
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/tourism', tags: ['Среда'], summary: 'Туризм: ночёвки в местах размещения (tour_occ_nim, tour_occ_nin3)', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const geos = comparisonGeos({ geo, compare: parseCompare(q.compare, cat) });
      const country = geo === EU_AGGREGATE ? 'ES' : geo;
      const prefix = country === 'GR' ? 'EL' : country;
      const [nights, pop, regions] = await Promise.all([
        loadPoints(pool, cat.snapshotId, { kinds: ['tour.nights'], geos: ALL_GEOS, codes: ['TOTAL', 'FOR'] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['pop.total'], geos: ALL_GEOS, codes: ['-', 'TOTAL'] }),
        pool.query<{ geo: string; code: string; period: string; value: number | null; name: string | null }>(
          `SELECT sp.geo, sp.code, sp.period, sp.value::float8 AS value, coalesce(g.name_ru, g.name_original) AS name
           FROM series_points sp LEFT JOIN geographies g ON g.scheme = 'NUTS' AND g.version = 'atlas' AND g.code = sp.geo
           WHERE sp.snapshot_id = $1 AND sp.kind = 'tour.region' AND sp.geo LIKE $2 || '%'`,
          [cat.snapshotId, prefix],
        ),
      ]);
      const months = (x: string, code: string) => nights.filter((p) => p.geo === x && p.code === code);
      const yearSum = (pts: PointRec[], y: string) => {
        const v = pts.filter((p) => p.period.startsWith(`${y}-`) && p.value !== null);
        return v.length === 12 ? v.reduce((s, p) => s + p.value!, 0) : null;
      };
      const fullYear = (pts: PointRec[]) => [...new Set(pts.map((p) => p.period.slice(0, 4)))].sort().reverse().find((y) => yearSum(pts, y) !== null) ?? null;
      const popOf = (x: string, y: string) => {
        const pts = pop.filter((p) => p.geo === x && p.value !== null && p.period <= y).sort((a, b) => a.period.localeCompare(b.period));
        return pts.at(-1)?.value ?? null;
      };
      const table = ALL_GEOS.map((x) => {
        const tot = months(x, 'TOTAL');
        const y = fullYear(tot);
        if (!y) return null;
        const n = yearSum(tot, y)!;
        const prev = yearSum(tot, String(Number(y) - 1));
        const base19 = yearSum(tot, '2019');
        const foreign = yearSum(months(x, 'FOR'), y);
        const p = popOf(x, y);
        return { geo: x, year: y, nights: n, perCapita: p ? n / p : null, foreignShare: foreign !== null ? (100 * foreign) / n : null, yoy: prev ? 100 * (n / prev - 1) : null, vs2019: base19 ? 100 * (n / base19 - 1) : null };
      }).filter((t): t is NonNullable<typeof t> => t !== null);
      const seasonality = geos.map((x) => {
        const tot = months(x, 'TOTAL');
        const y = fullYear(tot);
        const total = y ? yearSum(tot, y) : null;
        return {
          geo: x,
          year: y,
          months: Array.from({ length: 12 }, (_, i) => {
            const v = y ? tot.find((p) => p.period === `${y}-${String(i + 1).padStart(2, '0')}`)?.value : null;
            return v !== null && v !== undefined && total ? (100 * v) / total : null;
          }),
        };
      });
      const regYear = regions.rows.reduce((mx, r) => (r.value !== null && r.period > mx ? r.period : mx), '');
      const regionRows = [...new Set(regions.rows.map((r) => r.geo))].map((nuts) => {
        const at = (code: string) => regions.rows.find((r) => r.geo === nuts && r.code === code && r.period === regYear)?.value ?? null;
        return { nuts, name: regions.rows.find((r) => r.geo === nuts)?.name ?? nuts, nights: at('NR'), perThousand: at('P_THAB') };
      });
      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          country,
          monthly: geos.map((x) => ({ geo: x, total: months(x, 'TOTAL').map(toPoint), foreign: months(x, 'FOR').map(toPoint) })),
          seasonality,
          table,
          regions: { year: regYear || null, rows: regionRows },
          note: 'Ночёвки во всех местах размещения (гостиницы, апартаменты, кемпинги, NACE I55.1–I55.3). Год — последний полный (12 месяцев).',
        },
        200,
      );
    },
  );
  r.openapi(
    createRoute({ method: 'get', path: '/cost-structure', tags: ['Рынки'], summary: 'Структура затрат отрасли: доли персонала, прибыли и закупок в обороте (SBS)', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const nace = parseNace(q.nace, cat);
      const period = parsePeriod(q.period);
      const endYear = parseRange(period)?.to ?? (period === 'avg' ? '2024' : period);
      const years = parseRange(period)?.n ?? 1;
      const pliPts = await loadPoints(pool, cat.snapshotId, { kinds: ['ppp.pli'], geos: ALL_GEOS, codes: ['A01'] });
      const pliOf = (g: string) => pliPts.filter((p) => p.geo === g && p.value !== null && p.period <= endYear).sort((a, b) => a.period.localeCompare(b.period)).at(-1) ?? null;
      const res = await pool.query<{ geo: string; t: number | null; sc: number | null; gos: number | null; va: number | null; emp: number | null; ent: number | null; pce: number | null; lp: number | null }>(
        `SELECT geo, turnover_eur::float8 AS t, staff_cost_eur::float8 AS sc, gos_eur::float8 AS gos, value_added_eur::float8 AS va,
                employed::float8 AS emp, sbs_enterprises::float8 AS ent, personnel_cost_per_employee::float8 AS pce, labour_productivity::float8 AS lp
         FROM ${marketSource(period)} WHERE nace = $2`,
        [cat.snapshotId, nace],
      );
      const share = (x: number | null, t: number | null) => (x !== null && t ? (100 * x) / t : null);
      const rows = res.rows.map((r) => ({
        geo: r.geo,
        staffShare: share(r.sc, r.t),
        gosShare: share(r.gos, r.t),
        vaShare: share(r.va, r.t),
        purchasesShare: r.va !== null && r.t ? 100 - (100 * r.va) / r.t : null,
        empPerFirm: r.emp !== null && r.ent ? r.emp / r.ent : null,
        costPerEmployee: r.pce,
        productivity: r.lp,
        staffToVa: share(r.sc, r.va),
        // Per-firm flows: annual average over the range (sums ÷ years), divided by end-year enterprise count.
        turnoverPerFirm: r.t !== null && r.ent ? r.t / years / r.ent : null,
        staffCostPerFirm: r.sc !== null && r.ent ? r.sc / years / r.ent : null,
        gosPerFirm: r.gos !== null && r.ent ? r.gos / years / r.ent : null,
        pli: pliOf(r.geo)?.value ?? null,
        pliYear: pliOf(r.geo)?.period ?? null,
        costPerEmployeePps: r.pce !== null && pliOf(r.geo)?.value ? r.pce / (pliOf(r.geo)!.value! / 100) : null,
      }));
      return c.json(
        {
          snapshotId: cat.snapshotId,
          nace,
          period,
          rows,
          note: 'Доли от чистого оборота (SBS). Добавленная стоимость = персонал + валовая прибыль (GOS). Закупки и внешние услуги ≈ оборот − добавленная стоимость — оценка: включает изменение запасов. Прибыль на фирму — средняя (GOS / число фирм), не медиана: крупные компании её завышают. Затраты на наёмного в ППС — с поправкой на уровень цен (ЕС = 100).',
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/risk', tags: ['Рынки'], summary: 'Рейтинг риска отрасли по странам: перцентили закрытий, выживаемости, маржи, банкротств, издержек и волатильности', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const nace = parseNace(q.nace, cat);
      const period = parsePeriod(q.period);
      const d = await riskData(pool, cat.snapshotId, nace, period);
      const history = await riskHistory(pool, cat.snapshotId, nace, d.pulse, d.costs);
      return c.json(
        {
          snapshotId: cat.snapshotId,
          nace,
          period,
          factors: RISK_FACTORS.map((f) => ({ ...f })),
          minCoverage: MIN_COVERAGE,
          pulseGroup: d.pulseGroup,
          rows: d.rows,
          history: history.map((h) => ({ year: h.year, scores: h.rows.map((r) => ({ geo: r.geo, score: r.score, level: r.level, coverage: r.coverage })) })),
          historyNote: 'По годам: банкротства — год к году, давление на маржу — на этот год (в 2021 не считается), выживаемость есть только за 2024. Перцентили относительные: рост риска значит, что страна стала рискованнее на фоне других стран.',
          note: 'Риск 0–100: взвешенный перцентиль страны среди стран каталога по каждому фактору (100 — самый рискованный). Нет оценки, если факторы покрывают меньше 60% веса. Низкий < 35, высокий > 65.',
        },
        200,
      );
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/risk/sectors', tags: ['Рынки'], summary: 'Рейтинг риска всех отраслей одной страны', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const period = parsePeriod(q.period);
      return c.json({ snapshotId: cat.snapshotId, geo, period, rows: await riskSectors(pool, cat.snapshotId, geo, period) }, 200);
    },
  );

  r.openapi(
    createRoute({ method: 'get', path: '/country-start', tags: ['Среда'], summary: 'Стартовая среда страны: демография бизнеса всей экономики, банкротства, электроэнергия, минимальная зарплата, уровень цен', request: { query: ScopeQuery }, responses: jsonOk(SnapshotLoose) }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const period = parsePeriod(q.period);
      const WHOLE = 'B-S_X_O_S94';
      const [facts, pulse, pts] = await Promise.all([
        pool.query<{ geo: string; birthRate: number | null; deathRate: number | null; netRate: number | null; s3: number | null; density: number | null; active: number | null }>(
          `SELECT geo, birth_rate::float8 AS "birthRate", death_rate::float8 AS "deathRate", net_rate::float8 AS "netRate", s3::float8 AS s3, density::float8 AS density, active::float8 AS active
           FROM ${marketSource(period)} WHERE nace = $2 AND geo = ANY($3)`,
          [cat.snapshotId, WHOLE, [geo, EU_AGGREGATE]],
        ),
        pulseData(pool, cat.snapshotId, WHOLE),
        loadPoints(pool, cat.snapshotId, { kinds: ['cost.electricity', 'lab.min_wage', 'ppp.pli'], geos: [geo, EU_AGGREGATE], codes: ['MWH20-499', 'EUR', 'A01'] }),
      ]);
      const latest = (g: string, kind: string) => {
        const p = pts.filter((x) => x.geo === g && x.kind === kind && x.value !== null).sort((a, b) => a.period.localeCompare(b.period)).at(-1);
        return p ? { value: p.value, period: p.period } : { value: null, period: null };
      };
      const side = (g: string) => {
        const f = facts.rows.find((r) => r.geo === g);
        const p = pulse.table.find((t) => t.geo === g);
        return {
          birthRate: f?.birthRate ?? null,
          deathRate: f?.deathRate ?? null,
          netRate: f?.netRate ?? null,
          s3: f?.s3 ?? null,
          density: f?.density ?? null,
          active: f?.active ?? null,
          regYoY: p?.regYoY ?? null,
          bkrYoY: p?.bkrYoY ?? null,
          pulsePeriod: p?.period ?? null,
          electricity: latest(g, 'cost.electricity'),
          minWage: latest(g, 'lab.min_wage'),
          pli: latest(g, 'ppp.pli'),
        };
      };
      return c.json({ snapshotId: cat.snapshotId, geo, period, nace: WHOLE, country: side(geo), eu: side(EU_AGGREGATE) }, 200);
    },
  );
  return r;
}

import { createRoute, z } from '@hono/zod-openapi';
import { COUNTRY_CODES, EU_AGGREGATE } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { loadPoints, toPoint, type PointRec } from '../repo/points.ts';
import { marketSource } from '../repo/range.ts';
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
    [/^G47(1|2)/, 'CP01', 'Цены продуктов питания (HICP CP01)'],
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
      const g = rbGroup(nace);
      const kinds = ['pulse.registrations:SCA', 'pulse.registrations:NSA', 'pulse.bankruptcies:SCA', 'pulse.bankruptcies:NSA'];
      const recs = await loadPoints(pool, cat.snapshotId, { kinds, geos: ALL_GEOS, codes: [g.code] });
      const pick = (geoCode: string, metric: string, pref: string[]) => {
        for (const a of pref) {
          const pts = recs.filter((p) => p.geo === geoCode && p.kind === `${metric}:${a}`);
          if (pts.some((p) => p.value !== null)) return { adjustment: a, points: pts };
        }
        return { adjustment: null, points: [] as PointRec[] };
      };
      const series = geos.map((x) => {
        const reg = pick(x, 'pulse.registrations', ['SCA', 'NSA']);
        const bkr = pick(x, 'pulse.bankruptcies', ['SCA', 'NSA']);
        return { geo: x, registrations: { adjustment: reg.adjustment, points: reg.points.map(toPoint) }, bankruptcies: { adjustment: bkr.adjustment, points: bkr.points.map(toPoint) } };
      });
      // Year-on-year change of the same quarter: unadjusted data is the right basis (seasonally adjusted as fallback).
      const table = ALL_GEOS.map((x) => {
        const reg = yoy(pick(x, 'pulse.registrations', ['NSA', 'SCA']).points, 4);
        const bkr = yoy(pick(x, 'pulse.bankruptcies', ['NSA', 'SCA']).points, 4);
        return { geo: x, period: reg.period ?? bkr.period, regYoY: reg.value, bkrYoY: bkr.value };
      }).filter((t) => t.period);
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
      const price = priceIndexFor(nace);
      const lci = lciCode(nace);
      const [prices, labour, elec] = await Promise.all([
        loadPoints(pool, cat.snapshotId, { kinds: ['price.hicp'], geos: ALL_GEOS, codes: [price.code] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['cost.labour_index'], geos: ALL_GEOS, codes: [lci] }),
        loadPoints(pool, cat.snapshotId, { kinds: ['cost.electricity'], geos: ALL_GEOS, codes: ['MWH20-499'] }),
      ]);
      const of = (recs: PointRec[], x: string) => recs.filter((p) => p.geo === x);
      const build = (x: string) => {
        const p = rebase(of(prices, x).map((r) => ({ period: r.period, value: r.value })));
        const l = rebase(of(labour, x).map((r) => ({ period: r.period, value: r.value })));
        const eAnnual = annualFromSemesters(of(elec, x));
        const e = rebase(eAnnual);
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
  return r;
}

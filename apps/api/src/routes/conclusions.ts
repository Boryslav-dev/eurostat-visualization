import { createRoute } from '@hono/zod-openapi';
import { COUNTRY_CODES, EU_AGGREGATE, fmtEur, fmtNum, fmtSigned, SEASONALITY_DEFAULT_YEARS, seasonality } from '@atlas/domain';
import { getCatalog } from '../context.ts';
import { kindCandidates, loadPoints, pickSeries, type PointRec } from '../repo/points.ts';
import { marketSource, parseRange } from '../repo/range.ts';
import { newRouter, type Deps } from '../router.ts';
import { jsonOk, ScopeQuery, SnapshotLoose } from '../schemas.ts';
import { parseGeo, parseNace, parsePeriod } from '../scope.ts';
import { riskData, riskHistory, RISK_FACTORS } from './insights.ts';

/**
 * Plain-language conclusions for one country × industry × period.
 * Every verdict is derived from published numbers with fixed, documented thresholds; missing inputs give 'na', never a guess.
 * Reference = EU-27 aggregate (or the median country when the EU itself is selected).
 */

type Verdict = 'good' | 'bad' | 'neutral' | 'na';
type Status = 'yes' | 'no' | 'na';
interface Fact { label: string; value: string; ref?: string }
interface Card { key: string; group: string; title: string; verdict: Verdict; headline: string; text: string; facts: Fact[]; link?: string; refLabel?: string }
type Row = Record<string, number | null>;

const COUNTRIES = COUNTRY_CODES.filter((g) => g !== 'GB');
const YEARS = ['2021', '2022', '2023', '2024', '2025'];
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const FACT_COLS = [
  'active', 'births', 'deaths', 'birth_rate', 'death_rate', 'net_rate', 'population', 'density', 'sbs_enterprises', 'turnover_eur', 'gos_eur', 'employed',
  'staff_cost_eur', 'value_added_eur', 'margin', 'avg_turn', 'labour_productivity', 'personnel_cost_per_employee', 's3', 'real_growth', 'real_index',
  'size_share_ge250', 'digital_pct', 'business_barrier',
];
const sel = FACT_COLS.map((c) => `${c}::float8 AS ${c}`).join(', ');

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10;
  const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};
const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const minus = (s: string) => s.replace(/^-/, '−');
const pct = (v: number | null | undefined, d = 1) => (ok(v) ? `${minus(fmtNum(v, d))}%` : 'н/д');
const sgn = (v: number | null | undefined, suffix = '%', d = 1) => (ok(v) ? fmtSigned(v, d, suffix) : 'н/д');
const eur = (v: number | null | undefined) => (ok(v) ? fmtEur(v) : 'н/д');
const num = (v: number | null | undefined, d = 1) => (ok(v) ? minus(fmtNum(v, d)) : 'н/д');
const dens = (v: number | null | undefined) => num(v, ok(v) && Math.abs(v) < 1 ? 2 : 1);
const ratio = (v: number | null | undefined, r: number | null | undefined) => (ok(v) && ok(r) && r !== 0 ? v / r : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** "на 12% выше, чем в ЕС-27" — within ±3% counts as "на уровне". */
function vsRef(v: number | null | undefined, r: number | null | undefined, refIn: string) {
  const q = ratio(v, r);
  if (q === null || !ok(v) || !ok(r) || v <= 0 || r <= 0) return `сравнить ${refIn} не с чем`;
  const d = 100 * (q - 1);
  if (Math.abs(d) < 3) return `на уровне ${refIn}`;
  // Large gaps read better as multiples: "в 2,4 раза больше", not "на 140% выше".
  if (q >= 2) return `в ${fmtNum(q, 1)} раза больше, чем ${refIn}`;
  if (q <= 0.5) return `в ${fmtNum(1 / q, 1)} раза меньше, чем ${refIn}`;
  return `на ${fmtNum(Math.abs(d), 0)}% ${d > 0 ? 'выше' : 'ниже'}, чем ${refIn}`;
}

/** Same for percent metrics: difference in percentage points (relative % is meaningless near or below zero). */
function vsRefPp(v: number | null | undefined, r: number | null | undefined, refIn: string) {
  if (!ok(v) || !ok(r)) return `сравнить ${refIn} не с чем`;
  const d = v - r;
  if (Math.abs(d) < 0.3) return `на уровне ${refIn}`;
  return `на ${fmtNum(Math.abs(d), 1)} п. п. ${d > 0 ? 'выше' : 'ниже'}, чем ${refIn}`;
}

/** Level vs reference with a relative band: 'high' above +band, 'low' below −band. */
function level(v: number | null | undefined, r: number | null | undefined, band: number): 'high' | 'low' | 'mid' | null {
  const q = ratio(v, r);
  if (q === null) return null;
  return q >= 1 + band ? 'high' : q <= 1 - band ? 'low' : 'mid';
}

function span(pts: { y: string; v: number | null }[]) {
  const v = pts.filter((p) => ok(p.v));
  if (v.length < 2) return null;
  const a = v[0]!;
  const b = v.at(-1)!;
  return { from: a.y, to: b.y, a: a.v!, b: b.v!, n: Number(b.y) - Number(a.y) };
}
const cagr = (s: ReturnType<typeof span>) => (s && s.a > 0 && s.b > 0 && s.n > 0 ? 100 * ((s.b / s.a) ** (1 / s.n) - 1) : null);

/** Household spending category (COICOP) that sells this industry's output. */
const COICOP_FOR: [RegExp, string, string][] = [
  [/^I5[56]/, 'CP11', 'рестораны и гостиницы'],
  [/^G47(1|2)|^C1[01]/, 'CP01', 'продукты питания и напитки'],
  [/^G477[12]|^C1[45]/, 'CP03', 'одежда и обувь'],
  [/^G473|^G45|^H49/, 'CP07', 'транспорт'],
  [/^N79|^R9[0-3]/, 'CP09', 'отдых и культура'],
  [/^P85/, 'CP10', 'образование'],
  [/^Q86|^G4773/, 'CP06', 'здоровье'],
  [/^S96/, 'CP12', 'прочие товары и услуги (в т. ч. личные услуги)'],
];
const TOURISM_LINKED = /^(I55|I56|N79|R9[0-3])/;
/** Industries that sell mainly to local households; for others turnover per resident is not local demand. */
const CONSUMER_FACING = /^(G45|G47|I5[56]|H49|N79|P85|Q86|R9|S95|S96)/;

/** Vacancy statistics are published by NACE section, some sections only in combination. */
function jvsCodes(nace: string) {
  const s = /^[A-Z]/.test(nace) && !nace.includes('-') ? nace[0]! : null;
  if (!s) return ['B-S'];
  const combos: Record<string, string> = { M: 'M_N', N: 'M_N', R: 'R_S', S: 'R_S', G: 'G-I', H: 'G-I', I: 'G-I' };
  return [s, ...(combos[s] ? [combos[s]] : []), 'B-S'];
}

const SIMILAR_FEATURES: { col: string; label: string; log?: boolean }[] = [
  { col: 'net_rate', label: 'чистый баланс' },
  { col: 'birth_rate', label: 'доля открытий' },
  { col: 'death_rate', label: 'доля закрытий' },
  { col: 'margin', label: 'маржа' },
  { col: 'density', label: 'плотность фирм', log: true },
  { col: 'real_growth', label: 'реальный рост' },
  { col: 's3', label: 'выживаемость' },
  { col: 'avg_turn', label: 'оборот на фирму', log: true },
  { col: 'labour_productivity', label: 'производительность', log: true },
  { col: 'personnel_cost_per_employee', label: 'затраты на персонал', log: true },
  { col: 'size_share_ge250', label: 'доля крупных компаний' },
];

function similarMarkets(all: Map<string, Row>, geo: string) {
  const geos = COUNTRIES.filter((g) => all.has(g));
  const z = new Map<string, Record<string, number>>();
  for (const f of SIMILAR_FEATURES) {
    const vals = geos.map((g) => all.get(g)![f.col]).map((v) => (ok(v) && (!f.log || v > 0) ? (f.log ? Math.log(v) : v) : null));
    const xs = vals.filter(ok);
    if (xs.length < 5) continue;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length) || 1;
    geos.forEach((g, i) => {
      if (vals[i] === null) return;
      z.set(g, { ...(z.get(g) ?? {}), [f.col]: (vals[i]! - mean) / sd });
    });
  }
  const me = z.get(geo);
  if (!me) return [];
  return geos
    .filter((g) => g !== geo && z.has(g))
    .map((g) => {
      const o = z.get(g)!;
      const shared = Object.keys(me).filter((k) => k in o);
      if (shared.length < 5) return null;
      const diffs = shared.map((k) => ({ k, d: Math.abs(me[k]! - o[k]!) }));
      const distance = Math.sqrt(diffs.reduce((a, x) => a + x.d ** 2, 0) / shared.length);
      const label = (k: string) => SIMILAR_FEATURES.find((f) => f.col === k)!.label;
      const sorted = [...diffs].sort((a, b) => a.d - b.d);
      return { geo: g, distance, shared: shared.length, alike: sorted.slice(0, 3).map((x) => label(x.k)), differ: sorted.slice(-2).reverse().filter((x) => x.d > 1).map((x) => label(x.k)) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3);
}

export function conclusionRoutes({ pool }: Deps) {
  const r = newRouter();
  r.openapi(
    createRoute({
      method: 'get',
      path: '/conclusions',
      tags: ['Рынки'],
      summary: 'Выводы простым языком: тип рынка, плюсы и минусы, карточки по метрикам, похожие рынки',
      request: { query: ScopeQuery },
      responses: jsonOk(SnapshotLoose),
    }),
    async (c) => {
      const q = c.req.valid('query');
      const cat = await getCatalog(pool);
      const geo = parseGeo(q.geo, cat);
      const nace = parseNace(q.nace, cat);
      const period = parsePeriod(q.period);
      const range = parseRange(period);
      const endYear = range?.to ?? (period === 'avg' ? '2024' : period);
      const nYears = range?.n ?? 1;
      const isEu = geo === EU_AGGREGATE;
      const refIn = isEu ? 'у медианной страны' : 'в ЕС-27';
      const refLabel = isEu ? 'медиана стран' : 'ЕС-27';
      const coicop = COICOP_FOR.find(([re]) => re.test(nace));
      const cpa = /^C\d{2}/.test(nace) ? nace.slice(0, 3) : null;

      const [yearlyRes, periodRes, risk, pts, monthly] = await Promise.all([
        pool.query<Row & { geo: string; period: string }>(
          `SELECT geo, period, ${sel} FROM market_facts WHERE snapshot_id = $1 AND nace = $2 AND geo = ANY($3) AND period ~ '^[0-9]{4}$'`,
          [cat.snapshotId, nace, [geo, EU_AGGREGATE]],
        ),
        pool.query<Row & { geo: string }>(`SELECT geo, ${sel} FROM ${marketSource(period)} WHERE nace = $2`, [cat.snapshotId, nace]),
        riskData(pool, cat.snapshotId, nace, period),
        loadPoints(pool, cat.snapshotId, {
          kinds: ['ppp.pli', 'ppp.volume_pc', 'jobs.vacancy_rate', 'eib.skills', 'proj.population', 'cons.spend_per_capita', 'cons.real_growth_pct', 'imp.share', 'tax.cit', 'tax.vat', 'tour.nights'],
          geos: [...COUNTRIES, EU_AGGREGATE],
          codes: ['A01', ...jvsCodes(nace), '-', 'TOTAL', 'Y_GE65', ...(coicop ? [coicop[1]] : []), ...(cpa ? [cpa] : [])],
        }),
        loadPoints(pool, cat.snapshotId, { kinds: kindCandidates('sts.monthly_index', null, ['NSA', '']), geos: [geo], codes: [nace] }),
      ]);
      const history = await riskHistory(pool, cat.snapshotId, nace, risk.pulse, risk.costs);

      const all = new Map(periodRes.rows.map((x) => [x.geo, x as Row]));
      const P: Row = all.get(geo) ?? {};
      // Reference levels: EU aggregate, or the median of countries when the EU is the subject.
      const R: Row = isEu
        ? Object.fromEntries(FACT_COLS.map((col) => [col, median(COUNTRIES.map((g) => all.get(g)?.[col]).filter(ok))]))
        : (all.get(EU_AGGREGATE) ?? {});
      // Trends start in 2022: 2021 is depressed by the pandemic in many industries, so growth from it overstates the trend.
      const trendFrom = endYear >= '2023' ? '2022' : '2021';
      // Trends never reach before the selected range; a single 2021→2022 step is the pandemic rebound, not a trend.
      const winFrom = range && range.from > trendFrom ? range.from : trendFrom;
      const rebound = winFrom === '2021';
      const rangeNote = range ? ` (суммарно за ${range.from}–${range.to})` : '';
      // EU subject: the reference of a ratio is the median of per-country ratios, not a ratio of column medians.
      const refOf = (fn: (row: Row) => number | null) => (isEu ? median(COUNTRIES.map((g) => fn(all.get(g) ?? {})).filter(ok)) : fn(R));
      const yearly = (g: string, col: string) => YEARS.filter((y) => y <= endYear).map((y) => ({ y, v: yearlyRes.rows.find((x) => x.geo === g && x.period === y)?.[col] ?? null }));
      const latestPt = (kind: string, g: string, code?: string, maxPeriod = '9999') =>
        pts.filter((p) => p.kind === kind && p.geo === g && (!code || p.code === code) && p.value !== null && p.period <= maxPeriod).sort((a, b) => a.period.localeCompare(b.period)).at(-1) ?? null;
      const at = (kind: string, g: string, code: string, period_: string) => pts.find((p) => p.kind === kind && p.geo === g && p.code === code && p.period === period_)?.value ?? null;

      // ---- derived indicators -------------------------------------------------------------
      const tw = (g: string, col: string) => yearly(g, col).filter((p) => p.y >= winFrom);
      const demandSpan = span(tw(geo, 'real_index'));
      const demandCagr = cagr(demandSpan);
      const demandCagrRef = isEu ? null : cagr(span(tw(EU_AGGREGATE, 'real_index')));
      const lastYoY = yearly(geo, 'real_growth').filter((p) => ok(p.v)).at(-1) ?? null;
      const marginSpan = span(tw(geo, 'margin'));
      const marginDelta = marginSpan ? marginSpan.b - marginSpan.a : null;
      const firmsSpan = span(tw(geo, 'active'));
      const firmsCagr = cagr(firmsSpan);
      const birthsSpan = span(tw(geo, 'births'));
      const birthsChange = birthsSpan && birthsSpan.a > 0 ? 100 * (birthsSpan.b / birthsSpan.a - 1) : null;
      // Firms vs demand are compared only over years where both are published.
      const both = tw(geo, 'active').map((p, i) => ({ y: p.y, a: p.v, d: tw(geo, 'real_index')[i]?.v ?? null })).filter((x) => ok(x.a) && ok(x.d));
      const bothSpan = span(both.map((x) => ({ y: x.y, v: x.a })));
      const firmsCagrC = cagr(bothSpan);
      const demandCagrC = cagr(span(both.map((x) => ({ y: x.y, v: x.d }))));
      const bothLabel = bothSpan ? ` (${bothSpan.from}–${bothSpan.to})` : '';
      const realPerFirm = demandCagrC !== null && firmsCagrC !== null ? 100 * ((1 + demandCagrC / 100) / (1 + firmsCagrC / 100) - 1) : null;

      const t = P.turnover_eur;
      const share = (x: number | null | undefined, base: number | null | undefined) => (ok(x) && ok(base) && base !== 0 ? (100 * x) / base : null);
      const staffShare = share(P.staff_cost_eur, t);
      const gosShare = share(P.gos_eur, t);
      const purchShare = ok(P.value_added_eur) && ok(t) && t ? 100 - (100 * P.value_added_eur) / t : null;
      const staffShareRef = refOf((row) => share(row.staff_cost_eur, row.turnover_eur));
      const perFirm = (x: number | null | undefined, row: Row) => (ok(x) && ok(row.sbs_enterprises) && row.sbs_enterprises ? x / nYears / row.sbs_enterprises : null);
      const empPerFirm = ratio(P.employed, P.sbs_enterprises);

      const pli = (g: string) => latestPt('ppp.pli', g, 'A01', endYear);
      const aic = (g: string) => latestPt('ppp.volume_pc', g, 'A01', endYear);
      const turnPcPps = (row: Row, g: string) => {
        const p = pli(g)?.value;
        return ok(row.turnover_eur) && ok(row.population) && row.population && ok(p) ? row.turnover_eur / nYears / row.population / (p / 100) : null;
      };
      const tppsGeo = turnPcPps(P, geo);
      const tppsRef = isEu ? median(COUNTRIES.map((g) => turnPcPps(all.get(g) ?? {}, g)).filter(ok)) : turnPcPps(R, EU_AGGREGATE);
      const costPps = (row: Row, g: string) => (ok(row.personnel_cost_per_employee) && ok(pli(g)?.value) ? row.personnel_cost_per_employee / (pli(g)!.value! / 100) : null);

      const riskRow = risk.rows.find((x) => x.geo === geo);
      const pulseRow = risk.pulse.table.find((x) => x.geo === geo);
      const pulseRef = risk.pulse.table.find((x) => x.geo === EU_AGGREGATE);
      const costsRow = risk.costs.table.find((x) => x.geo === geo);
      const elec = (g: string) => risk.costs.electricity.filter((p) => p.geo === g && p.value !== null).sort((a, b) => a.period.localeCompare(b.period)).at(-1) ?? null;

      // ---- market type --------------------------------------------------------------------
      const dT = rebound ? null : demandCagr;
      const growthHigh = dT === null ? 'na' : dT >= 2 ? 'yes' : 'no';
      const growthModest = dT === null ? 'na' : dT >= -0.5 && dT < 2 ? 'yes' : 'no';
      const growthNeg = dT === null ? 'na' : dT < -0.5 ? 'yes' : 'no';
      const mLevel = level(P.margin, R.margin, 0.1);
      const sLevel = level(P.s3, R.s3, 0.05);
      const dLevel = level(P.density, R.density, 0.1);
      const bLevel = level(P.birth_rate, R.birth_rate, 0.1);
      const xLevel = level(P.death_rate, R.death_rate, 0.1);
      const st = (cond: boolean | null): Status => (cond === null ? 'na' : cond ? 'yes' : 'no');
      // Overheating = the number of firms grows faster than real demand. High births with equally high closures is churn, not entry.
      // A shrinking firm count is never "many new competitors", even when demand shrinks faster.
      const manyNew =
        firmsCagrC !== null && demandCagrC !== null && !rebound ? firmsCagrC > 0 && firmsCagrC > demandCagrC + 1 : bLevel === null || !ok(P.net_rate) ? null : bLevel === 'high' && P.net_rate > 0;

      const dGrowth = `реальный объём рынка ${sgn(demandCagr)} в год${demandSpan ? ` (${demandSpan.from}–${demandSpan.to})` : ''}${rebound && demandSpan ? ' — восстановление после пандемии, для типа рынка не учитывается' : ''}`;
      const dMargin = `маржа ${pct(P.margin)} (${refLabel} ${pct(R.margin)})`;
      const dMarginTrend = `маржа ${marginSpan ? `${pct(marginSpan.a)} → ${pct(marginSpan.b)} (${marginSpan.from}–${marginSpan.to})` : 'н/д'}`;
      const dSurv = `выживаемость за 3 года ${pct(P.s3)} (${refLabel} ${pct(R.s3)})`;
      const dDens = `${dens(P.density)} фирм на 1000 жителей (${refLabel} ${dens(R.density)})`;
      const dBirth = `доля открытий ${pct(P.birth_rate)}${rangeNote} (${refLabel} ${pct(R.birth_rate)})`;
      const dFirms = firmsCagrC !== null && demandCagrC !== null ? `число фирм ${sgn(firmsCagrC)} в год при росте спроса ${sgn(demandCagrC)} в год${bothLabel}` : `${dBirth}, чистый баланс ${sgn(P.net_rate)}`;
      const dDeath = `доля закрытий ${pct(P.death_rate)}${rangeNote} (${refLabel} ${pct(R.death_rate)})`;

      const types = [
        {
          key: 'promising',
          label: 'Перспективный рынок',
          tone: 'good',
          core: ['Высокая маржа', 'Мало конкурентов'],
          gate: growthNeg !== 'yes' && mLevel !== 'low' && !(ok(P.margin) && P.margin < 0),
          gateNote: growthNeg === 'yes' ? 'Не засчитан: спрос падает.' : 'Не засчитан: маржа низкая или отрицательная.',
          criteria: [
            { label: 'Высокий рост спроса', tone: 'good', status: growthHigh, detail: dGrowth },
            { label: 'Высокая маржа', tone: 'good', status: st(mLevel && mLevel === 'high'), detail: dMargin },
            { label: 'Высокая выживаемость', tone: 'good', status: st(sLevel && sLevel === 'high'), detail: dSurv },
            { label: 'Мало конкурентов', tone: 'good', status: st(dLevel && dLevel === 'low'), detail: dDens },
          ],
        },
        {
          key: 'overheated',
          label: 'Перегретый рынок',
          tone: 'warn',
          core: ['Снижение маржи', 'Много новых конкурентов'],
          gate: growthHigh === 'yes',
          gateNote: growthHigh === 'na' ? 'Не засчитан: нет надёжных данных о росте спроса, а перегрев бывает только на быстро растущем рынке.' : 'Не засчитан: спрос растёт медленно, а перегрев бывает только на быстро растущем рынке.',
          criteria: [
            { label: 'Высокий рост спроса', tone: 'good', status: growthHigh, detail: dGrowth },
            { label: 'Снижение маржи', tone: 'bad', status: st(marginDelta === null ? null : marginDelta <= -1), detail: dMarginTrend },
            { label: 'Низкая выживаемость', tone: 'bad', status: st(sLevel && sLevel === 'low'), detail: dSurv },
            { label: 'Много новых конкурентов', tone: 'bad', status: st(manyNew), detail: dFirms },
          ],
        },
        {
          key: 'mature',
          label: 'Зрелый рынок',
          tone: 'neutral',
          core: ['Незначительный рост спроса', 'Стабильная маржа'],
          gate: growthModest !== 'no',
          gateNote: growthHigh === 'yes' ? 'Не засчитан: спрос быстро растёт.' : 'Не засчитан: спрос падает.',
          criteria: [
            { label: 'Незначительный рост спроса', tone: 'neutral', status: growthModest, detail: dGrowth },
            { label: 'Стабильная маржа', tone: 'good', status: st(marginDelta === null ? null : Math.abs(marginDelta) < 1), detail: dMarginTrend },
            { label: 'Высокая выживаемость', tone: 'good', status: st(sLevel && sLevel === 'high'), detail: dSurv },
            { label: 'Устоявшаяся конкуренция', tone: 'neutral', status: st(dLevel === null || manyNew === null ? null : dLevel !== 'low' && !manyNew), detail: `${dDens}; ${dFirms}` },
          ],
        },
        {
          key: 'stagnating',
          label: 'Стагнирующий рынок',
          tone: 'bad',
          core: ['Падение спроса', 'Низкая маржа'],
          gate: growthNeg === 'yes',
          gateNote: growthNeg === 'na' ? 'Не засчитан: нет надёжных данных о спросе, а стагнация — это прежде всего падающий спрос.' : 'Не засчитан: спрос не падает.',
          criteria: [
            { label: 'Падение спроса', tone: 'bad', status: growthNeg, detail: dGrowth },
            { label: 'Низкая маржа', tone: 'bad', status: st(mLevel && mLevel === 'low'), detail: dMargin },
            { label: 'Много закрытий', tone: 'bad', status: st(xLevel && xLevel === 'high'), detail: dDeath },
            { label: 'Мало новых участников', tone: 'neutral', status: st(bLevel && bLevel === 'low'), detail: dBirth },
          ],
        },
      ].map(({ core, gate, gateNote, ...x }) => {
        const own = x.criteria.some((k) => core.includes(k.label) && k.status === 'yes');
        return {
          ...x,
          matched: x.criteria.filter((k) => k.status === 'yes').length,
          available: x.criteria.filter((k) => k.status !== 'na').length,
          // A type needs one of its own defining signs (not only signs shared with another type) and no contradiction with demand.
          eligible: gate && own,
          note: !gate ? gateNote : own ? null : `Не засчитан: не совпал ни один из ключевых признаков (${core.join(' / ').toLowerCase()}).`,
        };
      });
      const ranked = types.filter((x) => x.eligible).sort((a, b) => b.matched - a.matched || b.matched / Math.max(1, b.available) - a.matched / Math.max(1, a.available));
      const top = ranked[0];
      const second = ranked[1];
      const enoughData = types.filter((x) => x.available >= 3).length >= 3;
      const marketType = !enoughData
        ? {
            key: 'insufficient',
            label: 'Недостаточно данных',
            confidence: 'none',
            summary:
              endYear >= '2025' && !ok(P.margin)
                ? 'Годовая структурная статистика (фирмы, маржа, выживаемость) за 2025 год ещё не опубликована Eurostat — выберите период по 2024 год.'
                : 'Для этой отрасли и страны опубликовано слишком мало показателей, чтобы определить тип рынка.',
          }
        : top && top.matched >= 3 && !(second && second.matched === top.matched)
          ? { key: top.key, label: top.label, confidence: 'high', summary: `${top.matched} из 4 признаков совпадают.` }
          : top && second && second.matched === top.matched && top.matched >= 2
            ? { key: 'mixed', label: 'Смешанные сигналы', confidence: 'low', summary: `«${top.label}» и «${second.label.toLowerCase()}» подтверждаются одинаково — по ${top.matched} из 4 признаков. Смотрите карточки ниже.` }
          : top && top.matched === 2 && (second?.matched ?? 0) < 2
            ? { key: top.key, label: `Скорее ${top.label.toLowerCase()}`, confidence: 'medium', summary: '2 из 4 признаков совпадают — сигнал слабый, смотрите карточки ниже.' }
            : { key: 'mixed', label: 'Смешанные сигналы', confidence: 'low', summary: 'Ни один тип рынка не подтверждается большинством признаков: у отрасли есть черты разных типов.' };

      // ---- cards --------------------------------------------------------------------------
      const cards: Card[] = [];
      // A card without its main number should not show a sentence full of "н/д".
      const add = (c: Card) =>
        cards.push(
          c.verdict === 'na' && c.text.includes('н/д')
            ? { ...c, text: endYear >= '2025' ? 'Эти показатели за 2025 год Eurostat ещё не опубликовал — выберите период, который заканчивается 2024 годом.' : 'Нужные показатели для этой отрасли, страны и периода не опубликованы.' }
            : { ...c, text: c.text.replace(/ \((?:ЕС-27|медиана стран)[:,]? н\/д\)/g, '').replace(/\s{2,}/g, ' ').trim() },
        );

      add({
        key: 'demand',
        group: 'Спрос',
        title: 'Растёт ли рынок',
        verdict: demandCagr === null ? 'na' : rebound ? 'neutral' : demandCagr >= 2 ? 'good' : demandCagr < -0.5 ? 'bad' : 'neutral',
        headline: demandCagr === null ? 'Нет индекса объёма' : rebound ? 'Рост искажён восстановлением после пандемии' : demandCagr >= 2 ? 'Рынок расширяется' : demandCagr < -0.5 ? 'Рынок сжимается' : 'Рынок почти не растёт',
        text:
          demandCagr === null
            ? 'Eurostat не публикует индекс реального объёма для этой отрасли и страны.'
            : `Реальный объём продаж (без инфляции) менялся в среднем на ${sgn(demandCagr)} в год за ${demandSpan!.from}–${demandSpan!.to}${winFrom === '2022' ? ' (с 2022 года, чтобы не учитывать восстановление после пандемии)' : rebound ? ' — это отскок после пандемии 2020–2021, а не устойчивый тренд; выберите период по 2023 год или позже' : ''}${ok(demandCagrRef) ? `; ${refIn} — ${sgn(demandCagrRef)}` : ''}. ${lastYoY ? `В ${lastYoY.y} году: ${sgn(lastYoY.v)}.` : ''}`,
        facts: [
          { label: 'Реальный рост в год', value: sgn(demandCagr), ref: sgn(demandCagrRef) },
          { label: `Последний год${lastYoY ? ` (${lastYoY.y})` : ''}`, value: sgn(lastYoY?.v) },
        ],
        link: '/demand',
      });

      const tppsLevel = level(tppsGeo, tppsRef, 0.1);
      add({
        key: 'size',
        group: 'Спрос',
        title: 'Размер рынка и покупательная способность',
        verdict: tppsLevel === null ? (ok(tppsGeo) ? 'neutral' : 'na') : !CONSUMER_FACING.test(nace) ? 'neutral' : tppsLevel === 'high' ? 'good' : tppsLevel === 'low' ? 'bad' : 'neutral',
        headline: tppsLevel === null ? (ok(tppsGeo) ? `${eur(tppsGeo)} на жителя, сравнения нет` : 'Нет данных о размере') : tppsLevel === 'high' ? 'Рынок большой на жителя' : tppsLevel === 'low' ? 'Рынок маленький на жителя' : 'Рынок среднего размера',
        text:
          tppsGeo === null
            ? 'Нет оборота отрасли или уровня цен за этот период.'
            : `На одного жителя приходится ${eur(tppsGeo)} оборота отрасли в год с поправкой на уровень цен — ${vsRef(tppsGeo, tppsRef, refIn)}${TOURISM_LINKED.test(nace) ? ' (в оборот входят и траты туристов)' : ''}.${CONSUMER_FACING.test(nace) ? '' : ' Отрасль продаёт в основном бизнесу или на экспорт, поэтому оборот на жителя не равен местному спросу — для неё это не плюс и не минус.'} Покупательная способность жителей (потребление на человека): ${num(aic(geo)?.value, 0)} при ЕС = 100.`,
        facts: [
          { label: 'Оборот на жителя, ППС', value: eur(tppsGeo), ref: eur(tppsRef) },
          { label: 'Потребление на жителя, ЕС = 100', value: num(aic(geo)?.value, 0), ref: '100' },
          { label: 'Уровень цен, ЕС = 100', value: num(pli(geo)?.value, 0), ref: '100' },
        ],
        link: '/demand',
      });

      if (coicop) {
        const sh = (g: string) => {
          const part = latestPt('cons.spend_per_capita', g, coicop[1]);
          const tot = part ? at('cons.spend_per_capita', g, 'TOTAL', part.period) : null;
          return { v: part && ok(tot) && tot ? (100 * part.value!) / tot : null, period: part?.period ?? null };
        };
        const g1 = sh(geo);
        const e1 = isEu ? { v: median(COUNTRIES.map((g) => sh(g).v).filter(ok)), period: null } : sh(EU_AGGREGATE);
        const gr = latestPt('cons.real_growth_pct', geo, coicop[1]);
        const lv = level(g1.v, e1.v, 0.1);
        add({
          key: 'household',
          group: 'Спрос',
          title: 'Доля расходов семей',
          verdict: lv === null ? 'na' : lv === 'high' ? 'good' : lv === 'low' ? 'bad' : 'neutral',
          headline: lv === null ? 'Нет данных о расходах' : lv === 'high' ? 'Семьи тратят на это больше обычного' : lv === 'low' ? 'Семьи тратят на это меньше обычного' : 'Обычная доля расходов',
          text: `Категория «${coicop[2]}» — ${pct(g1.v)} всех потребительских расходов на территории страны (национальные счета, включая траты туристов)${g1.period ? ` (${g1.period})` : ''}; ${isEu ? `у медианной страны — ${pct(e1.v)}. ` : `в ЕС — ${pct(e1.v)}. `}${gr ? `Реальные расходы на неё в ${gr.period}: ${sgn(gr.value)}.` : ''}`,
          facts: [
            { label: 'Доля в расходах', value: pct(g1.v), ref: pct(e1.v) },
            { label: `Реальный рост расходов${gr ? ` (${gr.period})` : ''}`, value: sgn(gr?.value) },
          ],
          link: '/demand',
        });
      }

      const p25 = at('proj.population', geo, 'TOTAL', '2025');
      const p35 = at('proj.population', geo, 'TOTAL', '2035');
      const o25 = at('proj.population', geo, 'Y_GE65', '2025');
      const o35 = at('proj.population', geo, 'Y_GE65', '2035');
      const popChange = ok(p25) && ok(p35) && p25 ? 100 * (p35 / p25 - 1) : null;
      add({
        key: 'population',
        group: 'Спрос',
        title: 'Население к 2035 году',
        verdict: popChange === null ? 'na' : popChange >= 2 ? 'good' : popChange <= -2 ? 'bad' : 'neutral',
        headline: popChange === null ? 'Нет прогноза' : popChange >= 2 ? 'Число покупателей растёт' : popChange <= -2 ? 'Число покупателей сокращается' : 'Население почти не меняется',
        text:
          popChange === null
            ? 'Для этой страны нет прогноза Eurostat (proj_23np).'
            : `По базовому прогнозу Eurostat население изменится на ${sgn(popChange)} за 2025–2035. Доля людей 65+ — с ${pct(share(o25, p25))} до ${pct(share(o35, p35))}: важно, если ваши клиенты — молодёжь или пожилые.`,
        facts: [
          { label: 'Население 2025 → 2035', value: sgn(popChange) },
          { label: 'Доля 65+ в 2035', value: pct(share(o35, p35)) },
        ],
        link: '/demand',
      });

      // Seasonality: the industry's own unadjusted monthly sales, else tourist nights for tourism-linked industries.
      const stsMonthly = pickSeries(monthly, geo, nace, kindCandidates('sts.monthly_index', null, ['NSA', '']));
      const stsSeason = seasonality(Object.fromEntries(stsMonthly.points.map((p) => [p.period, p.value])), SEASONALITY_DEFAULT_YEARS);
      const tourSeason = TOURISM_LINKED.test(nace) ? seasonality(Object.fromEntries(pts.filter((p) => p.kind === 'tour.nights' && p.geo === geo && p.code === 'TOTAL').map((p) => [p.period, p.value])), SEASONALITY_DEFAULT_YEARS) : null;
      const season = stsSeason[0]?.n ? { rows: stsSeason, source: 'продажи отрасли (индекс STS без сезонной корректировки)' } : tourSeason?.[0]?.n ? { rows: tourSeason, source: 'ночёвки туристов (для отраслей, связанных с туризмом)' } : null;
      let seasonOut = null;
      if (season) {
        const idx = season.rows.map((x) => x.index ?? 0);
        const max = Math.max(...idx);
        const min = Math.min(...idx);
        const peak = idx.indexOf(max);
        const low = idx.indexOf(min);
        // Purchases scale with sales, staff costs stay: a month loses money when index/100 < staff / (staff + GOS).
        // Only for the industry's own sales; tourist nights are a demand profile, not revenue. A loss-making industry loses money every month.
        const proxy = season.rows === tourSeason;
        const lossAllYear = ok(gosShare) && gosShare <= 0;
        const threshold = !proxy && !lossAllYear && ok(staffShare) && ok(gosShare) && staffShare + gosShare > 0 ? (100 * staffShare) / (staffShare + gosShare) : null;
        const lossMonths = threshold === null ? null : idx.map((v, i) => ({ v, i })).filter((x) => x.v < threshold).map((x) => MONTHS[x.i]!);
        const amp = min > 0 ? max / min : null;
        seasonOut = { source: season.source, years: season.rows[0]!.n, index: idx, threshold, lossMonths };
        add({
          key: 'season',
          group: 'Спрос',
          title: 'Сезонность',
          verdict: lossMonths && lossMonths.length >= 3 ? 'bad' : !proxy && amp !== null && amp < 1.25 && !lossMonths?.length ? 'good' : 'neutral',
          headline:
            lossMonths && lossMonths.length >= 3
              ? `${lossMonths.length} ${plural(lossMonths.length, 'убыточный месяц', 'убыточных месяца', 'убыточных месяцев')} в году (оценка)`
              : amp !== null && amp < 1.25 && !lossMonths?.length
                ? 'Спрос ровный весь год'
                : lossMonths?.length
                  ? `${lossMonths.length} ${plural(lossMonths.length, 'слабый месяц', 'слабых месяца', 'слабых месяцев')}, остальной год ровный`
                  : 'Заметные сезонные колебания',
          text: `Пик — ${MONTHS[peak]} (${fmtNum(max, 0)}% от среднего месяца), минимум — ${MONTHS[low]} (${fmtNum(min, 0)}%). ${
            lossMonths === null
              ? proxy
                ? 'Это профиль туристического спроса в стране, а не продажи отрасли, поэтому убыточные месяцы по нему не оцениваются.'
                : lossAllYear
                  ? 'В среднем отрасль убыточна весь год — дело не в сезонности.'
                  : ''
              : lossMonths.length
                ? `Оценка: если персонал постоянный, а закупки меняются вместе с выручкой, средняя фирма уходит в минус, когда продажи ниже ${fmtNum(threshold!, 0)}% среднего, — это ${lossMonths.join(', ')}. Нужен запас денег на эти месяцы.`
                : `Оценка: даже в слабый месяц выручки средней фирмы хватает, чтобы покрыть персонал (порог — ${fmtNum(threshold!, 0)}% среднего месяца).`
          } Источник: ${season.source}.`,
          facts: [
            { label: 'Пик / минимум', value: `${fmtNum(max, 0)}% / ${fmtNum(min, 0)}%` },
            { label: 'Месяцев в минус (оценка)', value: lossMonths === null ? 'н/д' : String(lossMonths.length) },
          ],
          link: TOURISM_LINKED.test(nace) ? '/tourism' : '/demand',
        });
      }

      add({
        key: 'competition',
        group: 'Конкуренция',
        title: 'Сколько конкурентов',
        verdict: dLevel === null ? (ok(P.density) ? 'neutral' : 'na') : dLevel === 'low' ? 'good' : dLevel === 'high' ? 'bad' : 'neutral',
        headline: dLevel === null ? (ok(P.density) ? `${dens(P.density)} фирм на 1000 жителей, сравнения нет` : 'Нет данных о плотности') : dLevel === 'low' ? 'Конкурентов меньше обычного' : dLevel === 'high' ? 'Рынок насыщен конкурентами' : 'Обычная плотность конкурентов',
        text: `${ok(P.density) ? `${dens(P.density)} фирм на 1000 жителей — ${vsRef(P.density, R.density, refIn)}.` : 'Плотность фирм за этот период не опубликована.'} ${
          firmsCagrC !== null && demandCagrC !== null && realPerFirm !== null
            ? `За ${bothSpan!.from}–${bothSpan!.to}: число фирм ${sgn(firmsCagrC)} в год, реальный объём рынка ${sgn(demandCagrC)} в год — ${Math.abs(realPerFirm) < 0.1 ? 'доля рынка на одну фирму почти не меняется' : `на одну фирму приходится ${realPerFirm > 0 ? 'всё больше' : 'всё меньше'} рынка (${sgn(realPerFirm)} в год)`}${rebound ? '; учтите отскок после пандемии' : ''}.`
            : ''
        }`,
        facts: [
          { label: 'Фирм на 1000 жителей', value: dens(P.density), ref: dens(R.density) },
          { label: 'Число фирм, в год', value: sgn(firmsCagrC ?? firmsCagr) },
          { label: 'Рынок на одну фирму, в год', value: sgn(realPerFirm) },
        ],
        link: '/compare',
      });

      const net = P.net_rate;
      add({
        key: 'entrants',
        group: 'Конкуренция',
        title: 'Новые игроки и закрытия',
        verdict: !ok(net) ? 'na' : net < -0.2 || xLevel === 'high' ? 'bad' : net > 0.2 && bLevel !== 'high' && !manyNew ? 'good' : 'neutral',
        headline: !ok(net)
          ? 'Нет демографии бизнеса'
          : net < -0.2
            ? 'Закрывается больше, чем открывается'
            : bLevel === 'high' && xLevel === 'high'
              ? 'Высокая текучесть: много открытий и закрытий'
              : xLevel === 'high'
                ? 'Много закрытий'
                : bLevel === 'high'
                  ? 'Много новых игроков'
                  : net > 0.2 && manyNew
                    ? 'Фирм прибавляется быстрее, чем растёт спрос'
                    : net > 0.2
                    ? 'Фирм становится больше, без перегрева'
                    : 'Число фирм почти не меняется',
        text: `Открылось ${pct(P.birth_rate)} от числа активных фирм, закрылось ${pct(P.death_rate)}; чистый баланс ${sgn(net)}${rangeNote}.${ok(R.birth_rate) && ok(R.death_rate) ? ` ${refLabel}: открытия ${pct(R.birth_rate)}, закрытия ${pct(R.death_rate)}.` : ''}${birthsChange !== null ? ` Число открытий с ${birthsSpan!.from} по ${birthsSpan!.to}: ${Math.abs(birthsChange) < 0.5 ? 'почти без изменений' : sgn(birthsChange, '%', 0)}.` : ''}`,
        facts: [
          { label: 'Открытия', value: pct(P.birth_rate), ref: pct(R.birth_rate) },
          { label: 'Закрытия', value: pct(P.death_rate), ref: pct(R.death_rate) },
          { label: 'Чистый баланс', value: sgn(net), ref: sgn(R.net_rate) },
        ],
        link: '/compare',
      });

      add({
        key: 'survival',
        group: 'Конкуренция',
        title: 'Выживаемость новых фирм',
        verdict: sLevel === null ? (ok(P.s3) ? 'neutral' : 'na') : sLevel === 'high' ? 'good' : sLevel === 'low' ? 'bad' : 'neutral',
        headline: sLevel === null ? (ok(P.s3) ? `Через 3 года живы ${pct(P.s3)} фирм, сравнения нет` : 'Нет данных о выживаемости') : sLevel === 'high' ? 'Новые фирмы держатся лучше обычного' : sLevel === 'low' ? 'Новые фирмы закрываются чаще обычного' : 'Обычная выживаемость',
        text: ok(P.s3)
          ? `Из фирм, открытых три года назад, работают ${pct(P.s3)} — ${vsRefPp(P.s3, R.s3, refIn)}. Значит, примерно ${fmtNum(100 - P.s3, 0)} из 100 новых фирм не доживают до 3 лет.`
          : 'Выживаемость опубликована только за 2024 год — выберите период, который заканчивается 2024 годом.',
        facts: [{ label: 'Живы через 3 года', value: pct(P.s3), ref: pct(R.s3) }],
        link: '/compare',
      });

      const big = P.size_share_ge250;
      add({
        key: 'concentration',
        group: 'Конкуренция',
        title: 'Концентрация рынка',
        verdict: !ok(big) ? 'na' : big >= 50 ? 'bad' : big <= 20 ? 'good' : 'neutral',
        headline: !ok(big) ? 'Нет данных о крупных компаниях' : big >= 50 ? 'Рынок держат крупные игроки' : big <= 20 ? 'Рынок малого бизнеса' : 'Смешанный рынок',
        text: ok(big)
          ? `Компании с 250+ сотрудниками дают ${pct(big)} оборота отрасли (${refLabel}: ${pct(R.size_share_ge250)}). ${big >= 50 ? 'Малой фирме придётся конкурировать с сетями — ищите нишу, где сетям неудобно.' : big <= 20 ? 'Крупных игроков мало: малые фирмы конкурируют друг с другом на равных.' : ''}`
          : 'Eurostat не публикует разбивку оборота по размеру компаний для этой отрасли.',
        facts: [{ label: 'Доля оборота 250+', value: pct(big), ref: pct(R.size_share_ge250) }],
      });

      const gosFirm = perFirm(P.gos_eur, P);
      add({
        key: 'scale',
        group: 'Деньги',
        title: 'Масштаб типичной фирмы',
        verdict: ok(P.avg_turn) ? 'neutral' : 'na',
        headline: ok(empPerFirm) ? `В среднем ${num(empPerFirm)} занятых на фирму` : 'Нет данных о масштабе',
        text: `Средняя фирма: оборот ${eur(perFirm(t, P))} в год, ${num(empPerFirm)} занятых, валовая прибыль ${eur(gosFirm)} в год. Это среднее, а не медиана: крупные компании его завышают, типичная малая фирма обычно меньше.`,
        facts: [
          { label: 'Оборот на фирму', value: eur(perFirm(t, P)), ref: eur(refOf((row) => perFirm(row.turnover_eur, row))) },
          { label: 'Прибыль на фирму (средняя)', value: eur(gosFirm), ref: eur(refOf((row) => perFirm(row.gos_eur, row))) },
          { label: 'Занятых на фирму', value: num(empPerFirm), ref: num(refOf((row) => ratio(row.employed, row.sbs_enterprises))) },
        ],
        link: '/model',
      });

      const falling = marginDelta !== null && marginDelta <= -1;
      add({
        key: 'margin',
        group: 'Деньги',
        title: 'Рентабельность',
        verdict: mLevel === null ? (ok(P.margin) ? (falling || P.margin < 0 ? 'bad' : 'neutral') : 'na') : ok(P.margin) && P.margin < 0 ? 'bad' : mLevel === 'low' ? 'bad' : falling ? (mLevel === 'high' ? 'neutral' : 'bad') : mLevel === 'high' ? 'good' : 'neutral',
        headline:
          ok(P.margin) && P.margin < 0
            ? 'Отрасль в среднем убыточна'
            : mLevel === null
            ? ok(P.margin) ? (P.margin < 0 ? 'Отрасль в среднем убыточна' : `Маржа ${pct(P.margin)}${falling ? ' и снижается' : ''}, сравнения нет`) : 'Нет данных о марже'
            : mLevel === 'low'
              ? falling ? 'Маржа низкая и снижается' : 'Маржа ниже обычной'
              : mLevel === 'high'
                ? falling ? 'Маржа высокая, но снижается' : 'Маржа выше обычной'
                : falling ? 'Маржа снижается' : 'Обычная маржа',
        text: `Из каждых 100 € выручки после закупок и зарплат остаётся ${num(P.margin)} € валовой прибыли (до амортизации, процентов по кредитам и налога на прибыль; аренда помещений уже вычтена в закупках) — ${vsRefPp(P.margin, R.margin, refIn)}.${marginSpan ? ` С ${marginSpan.from} по ${marginSpan.to} маржа ${marginDelta! <= -1 ? 'снизилась' : marginDelta! >= 1 ? 'выросла' : 'почти не менялась'}: ${pct(marginSpan.a)} → ${pct(marginSpan.b)}.` : ''}`,
        facts: [
          { label: 'Маржа (GOS / оборот)', value: pct(P.margin), ref: pct(R.margin) },
          { label: 'Изменение', value: marginSpan ? sgn(marginDelta, ' п. п.') : 'н/д' },
        ],
        link: '/compare',
      });

      add({
        key: 'structure',
        group: 'Деньги',
        title: 'Куда уходит выручка',
        verdict: ok(staffShare) ? 'neutral' : 'na',
        headline: ok(staffShare) ? (staffShare >= 30 ? 'Трудоёмкий бизнес' : ok(purchShare) && purchShare >= 70 ? 'Бизнес на закупках' : 'Сбалансированная структура') : 'Нет структуры затрат',
        text: `Из 100 € выручки: закупки и внешние услуги ≈ ${num(purchShare, 0)} €, персонал ${num(staffShare, 0)} €, валовая прибыль ${num(gosShare, 0)} €. ${
          ok(staffShare) && staffShare >= 30 ? 'Главный риск — рост зарплат.' : ok(purchShare) && purchShare >= 70 ? 'Главный риск — цены поставщиков; маржа зависит от закупочных условий.' : ''
        }`,
        facts: [
          { label: 'Закупки (оценка)', value: pct(purchShare, 0) },
          { label: 'Персонал', value: pct(staffShare, 0), ref: pct(staffShareRef, 0) },
          { label: 'Валовая прибыль', value: pct(gosShare, 0) },
        ],
        link: '/overview',
      });

      const pressure = costsRow?.pressure ?? null;
      add({
        key: 'pressure',
        group: 'Издержки',
        title: 'Успевают ли цены за издержками',
        verdict: pressure === null ? 'na' : pressure > 2 ? 'bad' : pressure < -2 ? 'good' : 'neutral',
        headline: pressure === null ? 'Нет индексов цен и труда' : pressure > 2 ? 'Зарплаты растут быстрее цен' : pressure < -2 ? 'Цены растут быстрее зарплат' : 'Цены и зарплаты растут вровень',
        text:
          pressure === null
            ? 'Нет индекса цен или стоимости труда для этой страны.'
            : `С 2021 по ${costsRow!.year}: ${risk.priceIndex.exact ? 'цены отрасли' : 'общий уровень цен'} ${sgn(ok(costsRow!.price) ? costsRow!.price - 100 : null)}, стоимость труда ${sgn(ok(costsRow!.labour) ? costsRow!.labour - 100 : null)}${ok(costsRow!.electricity) ? `, электроэнергия ${sgn(costsRow!.electricity - 100)}` : ''}. ${pressure > 2 ? 'Маржу «съедают» зарплаты — закладывайте рост расходов на персонал. ' : pressure < -2 ? 'Цены обгоняют зарплаты — маржа под меньшим давлением. ' : ''}Цены: ${risk.priceIndex.label}.`,
        facts: [
          { label: 'Давление на маржу', value: sgn(pressure, ' п. п.') },
          { label: 'Электроэнергия, €/кВт·ч', value: num(elec(geo)?.value, 3), ref: num(elec(EU_AGGREGATE)?.value, 3) },
        ],
        link: '/costs',
      });

      const cpp = costPps(P, geo);
      const cppRef = isEu ? median(COUNTRIES.map((g) => costPps(all.get(g) ?? {}, g)).filter(ok)) : costPps(R, EU_AGGREGATE);
      // For an employer, labour is expensive relative to what staff produce: personnel costs / value added.
      const ulc = share(P.staff_cost_eur, P.value_added_eur);
      const ulcRef = refOf((row) => share(row.staff_cost_eur, row.value_added_eur));
      const cLevel = level(ulc, ulcRef, 0.05);
      add({
        key: 'labour',
        group: 'Издержки',
        title: 'Стоимость персонала',
        verdict: cLevel === null ? (ok(ulc) ? 'neutral' : 'na') : cLevel === 'low' ? 'good' : cLevel === 'high' ? 'bad' : 'neutral',
        headline: cLevel === null ? (ok(ulc) ? `Персонал — ${pct(ulc, 0)} добавленной стоимости, сравнения нет` : 'Нет данных о затратах на персонал') : cLevel === 'low' ? 'Персонал обходится дешевле обычного' : cLevel === 'high' ? 'Персонал «съедает» больше обычного' : 'Обычная нагрузка от зарплат',
        text: `На персонал уходит ${pct(ulc, 0)} созданной добавленной стоимости${ok(ulc) && ok(ulcRef) ? ` (${refLabel}: ${pct(ulcRef, 0)}) — ${cLevel === 'high' ? 'на прибыль остаётся меньше обычного' : cLevel === 'low' ? 'на прибыль остаётся больше обычного' : 'обычная доля'}` : `; данных ${refIn} для сравнения нет`}. Работодатель тратит на одного наёмного ${eur(P.personnel_cost_per_employee)} в год (зарплата и взносы); один занятый создаёт ${eur(P.labour_productivity)} добавленной стоимости. С поправкой на местные цены затраты на наёмного — ${eur(cpp)} (${refLabel}: ${eur(cppRef)}).`,
        facts: [
          { label: 'Персонал / добавленная стоимость', value: pct(ulc, 0), ref: pct(ulcRef, 0) },
          { label: 'Затраты на наёмного, €', value: eur(P.personnel_cost_per_employee), ref: eur(R.personnel_cost_per_employee) },
          { label: 'То же в ППС', value: eur(cpp), ref: eur(cppRef) },
        ],
        link: '/regulation',
      });

      const jvs = (g: string) => {
        for (const code of jvsCodes(nace)) {
          const p = latestPt('jobs.vacancy_rate', g, code);
          if (p) return p;
        }
        return null;
      };
      const vg = jvs(geo);
      const ve = vg && !isEu ? latestPt('jobs.vacancy_rate', EU_AGGREGATE, vg.code) : null;
      const eibG = latestPt('eib.skills', geo, '-');
      const eibE = eibG ? at('eib.skills', EU_AGGREGATE, '-', eibG.period) : null;
      const vLevel = level(vg?.value, ve?.value, 0.2);
      // Vacancy rates are not fully comparable between countries; the EIB survey is a cross-check.
      const eibAbove = ok(eibG?.value) && ok(eibE) && eibG.value > eibE;
      add({
        key: 'skills',
        group: 'Издержки',
        title: 'Дефицит специалистов',
        verdict: vLevel === null ? (vg || eibG ? 'neutral' : 'na') : vLevel === 'high' ? 'bad' : vLevel === 'low' && !eibAbove ? 'good' : 'neutral',
        headline:
          vLevel === null
            ? vg || eibG ? 'Нет сравнения вакансий с ЕС' : 'Нет статистики вакансий'
            : vLevel === 'high'
              ? 'Людей найти сложнее обычного'
              : vLevel === 'low'
                ? eibAbove ? 'Вакансий мало, но компании жалуются на нехватку кадров' : 'Людей найти проще обычного'
                : 'Обычная ситуация с наймом',
        text: `${vg ? `Доля незакрытых вакансий в отрасли (${vg.code === 'B-S' ? 'вся экономика' : `секция ${vg.code}`}): ${pct(vg.value)} в ${vg.period}${ve ? `, ${refIn} ${pct(ve.value)}` : ''}. ` : ''}${eibG ? `${pct(eibG.value, 0)} компаний называют нехватку кадров препятствием для инвестиций (опрос EIB ${eibG.period}${ok(eibE) ? `, ЕС ${pct(eibE, 0)}` : ''}).` : ''}`,
        facts: [
          { label: 'Вакансии, % мест', value: pct(vg?.value), ref: pct(ve?.value) },
          { label: 'Нехватка кадров (EIB)', value: pct(eibG?.value, 0), ref: pct(eibE, 0) },
        ],
        link: '/regulation',
      });

      const top2 = riskRow ? [...riskRow.factors].filter((f) => f.percentile !== null).sort((a, b) => b.percentile! - a.percentile!).slice(0, 2) : [];
      const factorLabel = (k: string) => RISK_FACTORS.find((f) => f.key === k)?.label ?? k;
      const hist = history.map((h) => ({ year: h.year, score: h.rows.find((x) => x.geo === geo)?.score ?? null })).filter((h) => ok(h.score));
      const histDelta = hist.length >= 2 ? hist.at(-1)!.score! - hist[0]!.score! : null;
      // The score is a weighted mean of factor percentiles, not a rank: count the countries that actually score lower.
      const scored = risk.rows.filter((x) => x.geo !== EU_AGGREGATE && ok(x.score));
      const saferThan = riskRow && ok(riskRow.score) ? scored.filter((x) => x.geo !== geo && x.score! > riskRow.score!).length : null;
      const riskier = top2.filter((f) => f.percentile! >= 60);
      add({
        key: 'risk',
        group: 'Риск и среда',
        title: 'Рейтинг риска',
        verdict: !riskRow?.level ? 'na' : riskRow.level === 'low' ? 'good' : riskRow.level === 'high' ? 'bad' : 'neutral',
        headline: !riskRow?.level ? 'Недостаточно данных для риска' : `Риск ${riskRow.level === 'low' ? 'низкий' : riskRow.level === 'high' ? 'высокий' : 'средний'}: ${fmtNum(riskRow.score, 0)} из 100`,
        text: riskRow?.level
          ? `Оценка — средневзвешенный перцентиль по семи факторам (0 — спокойнее всех, 100 — рискованнее всех).${!isEu && saferThan !== null ? ` Риск ниже, чем у ${saferThan} из ${scored.length - 1} других стран с оценкой.` : ''} ${riskier.length ? `Сильнее всего риск повышают: ${riskier.map((f) => factorLabel(f.key).toLowerCase()).join(' и ')}.` : 'Ни один фактор не выделяется в худшую сторону.'}${histDelta !== null ? ` По годам ${hist[0]!.year}–${hist.at(-1)!.year}: ${Math.abs(histDelta) < 5 ? 'без заметных изменений' : histDelta > 0 ? `риск вырос на ${fmtNum(histDelta, 0)} ${plural(Math.round(histDelta), 'пункт', 'пункта', 'пунктов')}` : `риск снизился на ${fmtNum(-histDelta, 0)} ${plural(Math.round(-histDelta), 'пункт', 'пункта', 'пунктов')}`} (относительно других стран).` : ''}`
          : `Факторы покрывают ${riskRow?.coverage ?? 0}% веса — меньше порога 60%.`,
        facts: [
          { label: 'Риск, 0–100', value: num(riskRow?.score, 0) },
          { label: 'Покрытие факторов', value: `${riskRow?.coverage ?? 0}%` },
        ],
        link: '/overview',
      });

      const reg = pulseRow?.regYoY ?? null;
      const bkr = pulseRow?.bkrYoY ?? null;
      add({
        key: 'pulse',
        group: 'Риск и среда',
        title: 'Свежий пульс',
        verdict: bkr === null && reg === null ? 'na' : ok(bkr) && bkr > 10 ? 'bad' : ok(bkr) && bkr < -10 && (reg ?? 0) >= 0 ? 'good' : 'neutral',
        headline: bkr === null && reg === null ? 'Нет квартальных данных' : ok(bkr) && bkr > 10 ? 'Банкротств заметно больше' : ok(bkr) && bkr < -10 ? 'Банкротств заметно меньше' : 'Без резких изменений',
        text:
          bkr === null && reg === null
            ? 'Квартальные регистрации и банкротства для этой группы отраслей не опубликованы.'
            : `К тому же кварталу год назад: регистрации новых фирм ${sgn(reg)}${pulseRow!.regPeriod ? ` (${pulseRow!.regPeriod})` : ''}, банкротства ${sgn(bkr)}${pulseRow!.bkrPeriod ? ` (${pulseRow!.bkrPeriod})` : ''}${pulseRef ? ` (ЕС: ${sgn(pulseRef.regYoY)} и ${sgn(pulseRef.bkrYoY)})` : ''}. Данные по группе «${risk.pulseGroup.label}» — это самый свежий сигнал, на полгода–год новее годовой статистики.`,
        facts: [
          { label: 'Регистрации, г/г', value: sgn(reg), ref: sgn(pulseRef?.regYoY) },
          { label: 'Банкротства, г/г', value: sgn(bkr), ref: sgn(pulseRef?.bkrYoY) },
        ],
        link: '/pulse',
      });

      const dig = P.digital_pct;
      add({
        key: 'digital',
        group: 'Риск и среда',
        title: 'Цифровизация отрасли',
        verdict: ok(dig) ? 'neutral' : 'na',
        headline: !ok(dig) ? 'Нет данных о цифровизации' : level(dig, R.digital_pct, 0.1) === 'high' ? 'Конкуренты хорошо оцифрованы' : level(dig, R.digital_pct, 0.1) === 'low' ? 'Отрасль отстаёт в цифре' : 'Обычный уровень цифровизации',
        text: ok(dig)
          ? `${pct(dig, 0)} фирм отрасли имеют как минимум базовый уровень цифровизации (${refLabel}: ${pct(R.digital_pct, 0)}). ${level(dig, R.digital_pct, 0.1) === 'low' ? 'Онлайн-запись, доставка или сайт могут стать вашим преимуществом.' : level(dig, R.digital_pct, 0.1) === 'high' ? 'Без онлайн-каналов будет сложно: клиенты к ним привыкли.' : ''}`
          : 'Индекс цифровой интенсивности (isoc_e_diin2) не опубликован для этой отрасли.',
        facts: [{ label: 'Фирм с базовой цифровизацией', value: pct(dig, 0), ref: pct(R.digital_pct, 0) }],
      });

      const taxRank = (kind: string) => {
        // returns how many other countries have a lower and a higher rate
        const vals = COUNTRIES.map((g) => latestPt(kind, g, '-')).filter((p): p is PointRec => !!p);
        const mine = vals.find((p) => p.geo === geo);
        if (!mine) return null;
        const med = median(vals.map((p) => p.value!));
        return { v: mine.value!, period: mine.period, med, lower: vals.filter((p) => p.value! < mine.value!).length, higher: vals.filter((p) => p.value! > mine.value!).length, n: vals.length };
      };
      const cit = taxRank('tax.cit');
      const vat = taxRank('tax.vat');
      if (!isEu) {
        add({
          key: 'taxes',
          group: 'Риск и среда',
          title: 'Налоги и регулирование',
          refLabel: 'медиана стран',
          verdict: !cit || cit.med === null ? 'na' : cit.v >= cit.med + 3 ? 'bad' : cit.v <= cit.med - 3 ? 'good' : 'neutral',
          headline: !cit || cit.med === null ? 'Нет данных о налогах' : cit.v >= cit.med + 3 ? 'Налог на прибыль выше обычного' : cit.v <= cit.med - 3 ? 'Налог на прибыль ниже обычного' : 'Обычный налог на прибыль',
          text: `${cit ? `Налог на прибыль ${pct(cit.v, 1)} — ${cit.med !== null && cit.v <= cit.med ? `ниже, чем в ${cit.higher}` : `выше, чем в ${cit.lower}`} из ${cit.n - 1} других стран (медиана ${pct(cit.med, 1)}). ` : ''}${vat ? `НДС ${pct(vat.v, 0)}. ` : ''}${ok(P.business_barrier) ? `${pct(P.business_barrier, 0)} компаний считают регулирование препятствием (EIB; ${refLabel} ${pct(R.business_barrier, 0)}).` : ''}`,
          facts: [
            { label: `Налог на прибыль${cit ? ` (${cit.period})` : ''}`, value: pct(cit?.v, 1), ref: pct(cit?.med, 1) },
            { label: 'НДС', value: pct(vat?.v, 0), ref: pct(vat?.med, 0) },
          ],
          link: '/regulation',
        });
      }

      if (cpa) {
        const ig = latestPt('imp.share', geo, cpa);
        const ie = latestPt('imp.share', EU_AGGREGATE, cpa);
        if (ig) {
          add({
            key: 'imports',
            group: 'Риск и среда',
            title: 'Импортозависимость',
            verdict: ig.value! >= 50 ? 'bad' : ig.value! <= 20 ? 'good' : 'neutral',
            headline: ig.value! >= 50 ? 'Рынок в основном импортный' : ig.value! <= 20 ? 'Рынок в основном местный' : 'Заметная доля импорта',
            text: `Импорт покрывает ${pct(ig.value, 0)} рынка продукции (CPA ${cpa}) в ${ig.period}${ie ? `; ЕС — ${pct(ie.value, 0)}` : ''}. ${ig.value! >= 50 ? 'Местному производителю придётся конкурировать с импортом по цене.' : ''}`,
            facts: [{ label: 'Доля импорта', value: pct(ig.value, 0), ref: pct(ie?.value, 0) }],
            link: '/demand',
          });
        }
      }

      // ---- country economy (IMF / ECB / Eurostat BCS): context only, does not touch type, risk or scores ----
      const EA = 'EA20';
      const macro = await loadPoints(pool, cat.snapshotId, {
        kinds: ['fc.gdp_growth', 'fin.sme_loan_rate', 'sent.esi', 'sent.consumer'],
        geos: [geo, EA, EU_AGGREGATE],
        codes: ['IMF', 'OECD', 'NFC_SMALL', '-'],
      });
      const mp = (kind: string, g: string, code: string, period_?: string) =>
        macro.filter((p) => p.kind === kind && p.geo === g && p.code === code && p.value !== null && (!period_ || p.period === period_)).sort((a, b) => a.period.localeCompare(b.period)).at(-1) ?? null;
      const nextYear = String(new Date().getUTCFullYear() + 1);
      const monthLabel = (p: string) => (/^\d{4}-\d{2}$/.test(p) ? `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}` : p);
      const fcGeo = isEu ? EA : geo;
      const fc = mp('fc.gdp_growth', fcGeo, 'IMF', nextYear);
      const fcRef = isEu ? null : mp('fc.gdp_growth', EA, 'IMF', nextYear);
      const fcOecd = mp('fc.gdp_growth', fcGeo, 'OECD', nextYear);
      const fcGap = fc && fcRef ? fc.value! - fcRef.value! : null;
      add({
        key: 'forecast',
        group: 'Экономика страны',
        title: 'Прогноз экономики',
        refLabel: 'еврозона (МВФ)',
        verdict: !fc ? 'na' : fcGap === null ? 'neutral' : fcGap >= 0.5 ? 'good' : fcGap <= -0.5 ? 'bad' : 'neutral',
        headline: !fc ? 'Прогноза МВФ нет' : fcGap === null ? `Еврозона: ВВП ${sgn(fc.value)} в ${nextYear}` : fcGap >= 0.5 ? 'Экономика будет расти быстрее еврозоны' : fcGap <= -0.5 ? 'Экономика будет расти медленнее еврозоны' : 'Рост экономики — как в еврозоне',
        text: fc
          ? `МВФ ждёт роста ВВП ${isEu ? 'еврозоны' : 'страны'} на ${pct(fc.value, 1)} в ${nextYear}${fcRef ? ` (еврозона — ${pct(fcRef.value, 1)})` : ''}.${fcOecd ? ` Прогноз OECD — ${pct(fcOecd.value, 1)}.` : ''} Это фон для спроса на всё: при быстром росте экономики клиентам проще тратить. Прогноз — не факт, его пересматривают дважды в год.`
          : 'МВФ не публикует прогноз для этой страны.',
        facts: [
          { label: `Рост ВВП ${nextYear}, МВФ`, value: pct(fc?.value, 1), ref: pct(fcRef?.value, 1) },
          ...(fcOecd ? [{ label: `Рост ВВП ${nextYear}, OECD`, value: pct(fcOecd.value, 1) }] : []),
        ],
        link: '/outlook',
      });

      const loan = mp('fin.sme_loan_rate', isEu ? EA : geo, 'NFC_SMALL');
      const loanRef = !isEu && loan ? mp('fin.sme_loan_rate', EA, 'NFC_SMALL', loan.period) : null;
      const loanGap = loan && loanRef ? loan.value! - loanRef.value! : null;
      add({
        key: 'credit',
        group: 'Экономика страны',
        title: 'Стоимость кредита',
        refLabel: 'еврозона',
        verdict: !loan ? 'na' : loanGap === null ? 'neutral' : loanGap <= -0.5 ? 'good' : loanGap >= 0.5 ? 'bad' : 'neutral',
        headline: !loan ? 'Ставки ЕЦБ для страны нет' : loanGap === null ? `Ставка в еврозоне ${pct(loan.value, 2)}` : loanGap <= -0.5 ? 'Кредит дешевле, чем в еврозоне' : loanGap >= 0.5 ? 'Кредит дороже, чем в еврозоне' : 'Кредит стоит как в еврозоне',
        text: loan
          ? `Новые кредиты фирмам до 250 тыс. € за ${monthLabel(loan.period)} выдавались в среднем под ${pct(loan.value, 2)} годовых${loanRef ? ` (еврозона — ${pct(loanRef.value, 2)})` : ''}. Это ориентир для малого бизнеса: ваша ставка зависит от банка и залога.`
          : 'Страна не входит в еврозону — ЕЦБ не публикует для неё ставку по кредитам малому бизнесу. Ориентир дадут местный центробанк или банки.',
        facts: [{ label: 'Ставка по кредитам до 250 тыс. €', value: pct(loan?.value, 2), ref: pct(loanRef?.value, 2) }],
        link: '/outlook',
      });

      const esi = mp('sent.esi', geo, '-');
      const cons = mp('sent.consumer', geo, '-');
      const esiRef = isEu ? null : esi ? mp('sent.esi', EU_AGGREGATE, '-', esi.period) : null;
      add({
        key: 'sentiment',
        group: 'Экономика страны',
        title: 'Настроение рынка',
        verdict: !esi ? 'na' : esi.value! > 102 ? 'good' : esi.value! < 98 ? 'bad' : 'neutral',
        headline: !esi ? 'Опросов настроения нет' : esi.value! > 102 ? 'Бизнес и покупатели настроены бодро' : esi.value! < 98 ? 'Бизнес и покупатели настроены мрачно' : 'Настроение обычное',
        text: esi
          ? `Индекс экономических настроений за ${monthLabel(esi.period)} — ${num(esi.value, 1)} (100 — обычный уровень за много лет${esiRef ? `; ЕС-27 — ${num(esiRef.value, 1)}` : ''}).${cons ? ` Уверенность потребителей: ${sgn(cons.value, '', 1)} (разница оптимистов и пессимистов).` : ''} Это ежемесячный опрос — самый свежий сигнал о спросе.`
          : 'Ежемесячный опрос Еврокомиссии для этой страны не проводится.',
        facts: [
          { label: 'Индекс настроений', value: num(esi?.value, 1), ref: num(esiRef?.value, 1) },
          { label: 'Уверенность потребителей', value: sgn(cons?.value, '', 1) },
        ],
        link: '/outlook',
      });

      // ---- trend chart, similar markets, summary --------------------------------------------
      const rebase = (pts_: { y: string; v: number | null }[]) => {
        const b = pts_.find((p) => p.y === winFrom)?.v;
        return pts_.map((p) => ({ period: p.y, value: ok(b) && ok(p.v) && b ? (100 * p.v) / b : null }));
      };
      const trendFor = (g: string) => {
        const firms = rebase(tw(g, 'active'));
        const volume = rebase(tw(g, 'real_index'));
        return {
          geo: g,
          firms,
          volume,
          perFirm: volume.map((v, i) => ({ period: v.period, value: ok(v.value) && ok(firms[i]?.value) && firms[i]!.value ? (100 * v.value) / firms[i]!.value! : null })),
          margin: tw(g, 'margin').map((p) => ({ period: p.y, value: p.v })),
        };
      };

      const pluses = cards.filter((x) => x.verdict === 'good').map((x) => ({ key: x.key, text: x.headline }));
      const minuses = cards.filter((x) => x.verdict === 'bad').map((x) => ({ key: x.key, text: x.headline }));
      const missing = cards.filter((x) => x.verdict === 'na').map((x) => x.title);

      return c.json(
        {
          snapshotId: cat.snapshotId,
          geo,
          nace,
          period,
          reference: refLabel,
          marketType,
          types,
          pluses,
          minuses,
          missing,
          cards,
          trend: { base: winFrom, geo: trendFor(geo), ref: isEu ? null : trendFor(EU_AGGREGATE) },
          season: seasonOut,
          similar: isEu ? [] : similarMarkets(all, geo),
          riskHistory: history.map((h) => ({ year: h.year, score: h.rows.find((x) => x.geo === geo)?.score ?? null })),
          notes: [
            'Пороги: «выше/ниже обычного» — отличие от ЕС-27 больше чем на 10% (выживаемость и доля персонала в добавленной стоимости — 5%, вакансии — 20%); высокий рост — от +2% в год, падение — ниже −0,5% в год; изменение маржи — от 1 п. п. Тренды считаются с 2022 года: 2021-й искажён пандемией.',
            'Тип рынка засчитывается, только если совпал хотя бы один его собственный признак (а не только общий с другим типом) и нет противоречия: «перегретым» не считается рынок с падающим спросом, «стагнирующим» — с быстрым ростом.',
            'Маржа — валовой операционный излишек / оборот (до налогов, амортизации и процентов).',
            'Стоимость входа и стартовый капитал не публикуются в открытых сопоставимых данных — посчитайте их во вкладке «Экономика».',
          ],
        },
        200,
      );
    },
  );
  return r;
}

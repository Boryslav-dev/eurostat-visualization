/**
 * Period sources. A period is a year ('2021'…'2025'), the legacy 'avg', or a range 'YYYY-YYYY'.
 * Ranges are absolute: flows are summed (only when every year is present — no substitution),
 * stocks are taken at the end year, rates are cumulative against the start-year stock,
 * margin = Σgos / Σturnover, real growth = compounded YoY growth (null if any year is broken/missing).
 * Period values are validated by parsePeriod before reaching SQL; the snapshot is always $1.
 */
export interface Range {
  from: string;
  to: string;
  n: number;
}

export function parseRange(p: string): Range | null {
  const m = /^(\d{4})-(\d{4})$/.exec(p);
  if (!m) return null;
  return { from: m[1]!, to: m[2]!, n: Number(m[2]) - Number(m[1]) + 1 };
}

const lit = (s: string) => {
  if (!/^(\d{4}|avg)$/.test(s)) throw new Error('invalid period literal');
  return `'${s}'`;
};

const sumIfComplete = (col: string, n: number) => `CASE WHEN count(${col}) = ${n} THEN sum(${col}) END`;

export function marketSource(period: string): string {
  const r = parseRange(period);
  if (!r) return `(SELECT * FROM market_facts WHERE snapshot_id = $1 AND period = ${lit(period)}) mf`;
  const F = lit(r.from);
  const T = lit(r.to);
  const end = (c: string) => `max(${c}) FILTER (WHERE period = ${T}) AS ${c}`;
  const start = (c: string) => `max(${c}) FILTER (WHERE period = ${F})`;
  const sum = (c: string) => `${sumIfComplete(c, r.n)} AS ${c}`;
  const cumRate = (flow: string) => `100 * ${sumIfComplete(flow, r.n)} / NULLIF(${start('active')}, 0)`;
  return `(SELECT snapshot_id, geo, nace, '${r.from}-${r.to}'::text AS period,
      ${end('active')}, ${sum('births')}, ${sum('deaths')}, ${sum('net')},
      ${cumRate('net')} AS net_rate, ${cumRate('births')} AS birth_rate, ${cumRate('deaths')} AS death_rate,
      ${end('population')}, ${end('density')}, ${end('rel_density')}, ${end('sbs_enterprises')},
      ${sum('turnover_eur')}, ${sum('gos_eur')}, ${end('employed')}, ${end('employees')}, ${sum('staff_cost_eur')}, ${sum('value_added_eur')},
      100 * ${sumIfComplete('gos_eur', r.n)} / NULLIF(${sumIfComplete('turnover_eur', r.n)}, 0) AS margin,
      ${end('avg_turn')}, ${end('turn_pc')}, ${end('labour_productivity')}, ${end('personnel_cost_per_employee')},
      ${end('s1')}, ${end('s3')}, ${end('s5')},
      CASE WHEN count(real_growth) FILTER (WHERE period > ${F}) = ${r.n - 1} AND ${r.n} > 1
           THEN 100 * (exp(sum(ln(1 + real_growth / 100)) FILTER (WHERE period > ${F})) - 1) END AS real_growth,
      ${end('real_index')}, ${end('size_share_ge250')}, ${end('digital_pct')}, ${end('business_barrier')}, ${end('cr4_employment')},
      (array_agg(flags ORDER BY period DESC))[1] AS flags,
      '{}'::jsonb AS reasons,
      (array_agg(sources ORDER BY period DESC))[1] - '_period' AS sources
    FROM market_facts
    WHERE snapshot_id = $1 AND period BETWEEN ${F} AND ${T} AND period <> 'avg'
    GROUP BY snapshot_id, geo, nace) mf`;
}

export function regionSource(period: string): string {
  const r = parseRange(period);
  if (!r) return `(SELECT * FROM region_facts WHERE snapshot_id = $1 AND period = ${lit(period)}) rf`;
  const F = lit(r.from);
  const T = lit(r.to);
  const end = (c: string) => `max(${c}) FILTER (WHERE period = ${T}) AS ${c}`;
  const startActive = `NULLIF(max(active) FILTER (WHERE period = ${F}), 0)`;
  return `(SELECT snapshot_id, nuts, country, region_group, '${r.from}-${r.to}'::text AS period,
      ${end('active')},
      ${sumIfComplete('births', r.n)} AS births, ${sumIfComplete('deaths', r.n)} AS deaths,
      100 * (${sumIfComplete('births', r.n)} - ${sumIfComplete('deaths', r.n)}) / ${startActive} AS net_rate,
      100 * ${sumIfComplete('births', r.n)} / ${startActive} AS birth_rate,
      100 * ${sumIfComplete('deaths', r.n)} / ${startActive} AS death_rate,
      ${end('s3')}, ${end('population')}, ${end('density')},
      (array_agg(flags ORDER BY period DESC))[1] AS flags, '{}'::jsonb AS reasons
    FROM region_facts
    WHERE snapshot_id = $1 AND period BETWEEN ${F} AND ${T} AND period <> 'avg'
    GROUP BY snapshot_id, nuts, country, region_group) rf`;
}

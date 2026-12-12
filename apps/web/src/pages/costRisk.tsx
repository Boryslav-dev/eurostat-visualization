import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { EU_AGGREGATE } from '@atlas/domain';
import { useCostStructure, useMeta, useRisk } from '../api/hooks.ts';
import type { CostStructureRow, Meta, Risk, RiskRow } from '../api/types.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, periodLabel, Section, States } from '../components/ui.tsx';
import { fmtValue, Num, th } from '../lib/format.tsx';
import { scopeGeos, useScope } from '../state/scope.ts';

export const RISK_UNIT: Record<string, string> = { deathRate: 'percent', s3: 'percent', margin: 'percent', bkrYoY: 'percent', netRate: 'percent', pressure: 'pp', volatility: 'pp' };
export const LEVEL_LABEL: Record<string, string> = { low: 'низкий', medium: 'средний', high: 'высокий' };

export function RiskBadge({ row }: { row: RiskRow | undefined }) {
  if (!row || row.score === null) return <span className="faint" title={row ? `Факторы покрывают ${row.coverage}% веса — меньше порога 60%` : 'Нет данных'}>н/д</span>;
  const cls = row.level === 'low' ? 'tone-pos' : row.level === 'high' ? 'tone-neg' : '';
  return (
    <span className={`num ${cls}`} title={`Риск ${Math.round(row.score)} из 100 (${LEVEL_LABEL[row.level!]}); покрытие факторов ${row.coverage}%`}>
      {Math.round(row.score)} <span className="xs">{LEVEL_LABEL[row.level!]}</span>
    </span>
  );
}

/** Sort rows by a numeric key or by country name; nulls last regardless of direction. */
export function sortRows<T extends { geo: string }>(rows: T[], key: string, dir: 'asc' | 'desc', meta: Meta | undefined, val: (r: T, k: string) => number | null) {
  return [...rows].sort((a, b) => {
    if (key === 'geo') {
      const c = countryName(meta, a.geo).localeCompare(countryName(meta, b.geo));
      return dir === 'asc' ? c : -c;
    }
    const av = val(a, key);
    const bv = val(b, key);
    if (av === null) return 1;
    if (bv === null) return -1;
    return dir === 'asc' ? av - bv : bv - av;
  });
}

function FactorBar({ p }: { p: number | null }) {
  if (p === null) return <span className="faint">н/д</span>;
  const color = p > 65 ? 'var(--bad)' : p < 35 ? 'var(--good)' : '#8a94a3';
  return (
    <span className="pbar" title={`Перцентиль риска ${Math.round(p)}: рискованнее ${Math.round(p)}% стран`}>
      <span className="pbar-track"><span className="pbar-fill" style={{ width: `${Math.max(2, p)}%`, background: color }} /></span>
      <span className="num">{Math.round(p)}</span>
    </span>
  );
}

export function riskFactorRows(d: Risk, geo: string) {
  const row = d.rows.find((r) => r.geo === geo);
  return d.factors.map((f) => ({ ...f, ...(row?.factors.find((x) => x.key === f.key) ?? { value: null, percentile: null }) }));
}

export function RiskSection() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useRisk(scope);
  return (
    <States q={q} empty={(d) => !d.rows.length}>
      {(d) => {
        const row = d.rows.find((r) => r.geo === scope.geo);
        const ranked = d.rows.filter((r) => r.score !== null).sort((a, b) => a.score! - b.score!);
        const factors = riskFactorRows(d, scope.geo);
        return (
          <div className="grid cols-2">
            <Section
              title={`Рейтинг риска: ${countryName(meta, scope.geo)}`}
              sub={`${periodLabel(scope.period)}; банкротства — ${d.pulseGroup.label}`}
              foot={d.note}
            >
              <div className="risk-head">
                <div className="kpi-value"><RiskBadge row={row} /></div>
                <div className="faint xs">из 100 · покрытие факторов {row?.coverage ?? 0}%</div>
              </div>
              <table className="dt plain">
                <thead>
                  <tr><th>Фактор</th><th className="r">Значение</th><th>Перцентиль риска</th><th className="r">Вес</th></tr>
                </thead>
                <tbody>
                  {factors.map((f) => (
                    <tr key={f.key}>
                      <td title={f.dir > 0 ? 'Чем выше значение, тем выше риск' : 'Чем ниже значение, тем выше риск'}>{f.label} <span className="faint xs">{f.dir > 0 ? '↑ риск' : '↓ риск'}</span></td>
                      <td className="r"><Num v={f.value} unit={RISK_UNIT[f.key] ?? 'percent'} /></td>
                      <td><FactorBar p={f.percentile} /></td>
                      <td className="r num">{f.weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <Section title="Риск по странам" sub="0 — самый спокойный рынок, 100 — самый рискованный среди стран каталога">
              <Chart
                height={Math.max(200, ranked.length * 20 + 20)}
                ariaLabel="Рейтинг риска по странам"
                option={{
                  grid: { left: 8, right: 40, top: 8, bottom: 8, containLabel: true },
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${Math.round(v)} из 100` },
                  xAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
                  yAxis: { type: 'category', inverse: true, data: ranked.map((r) => countryName(meta, r.geo)), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { fontSize: 11 } },
                  series: [
                    {
                      type: 'bar',
                      barMaxWidth: 10,
                      data: ranked.map((r) => {
                        const hl = r.geo === scope.geo || scope.compare.includes(r.geo) || r.geo === EU_AGGREGATE;
                        return { value: r.score, itemStyle: { color: hl ? geoColor(r.geo, scope.geo, scope.compare) : '#c9d0da', borderRadius: [0, 4, 4, 0] } };
                      }),
                      label: { show: true, position: 'right', fontSize: 10, color: '#5b6675', formatter: (p: { value: number }) => Math.round(p.value) },
                    },
                  ],
                }}
              />
            </Section>
            <Section title="Риск по годам" sub="Как менялся рейтинг риска относительно других стран" foot={d.historyNote}>
              <Chart
                height={240}
                ariaLabel="Рейтинг риска по годам"
                option={{
                  legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { fontSize: 11 } },
                  grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
                  tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v == null ? 'нет оценки' : `${Math.round(v)} из 100`) },
                  xAxis: { type: 'category', data: d.history.map((h) => h.year), boundaryGap: false },
                  yAxis: { type: 'value', min: 0, max: 100, splitLine: { lineStyle: { color: '#eef1f5' } } },
                  series: scopeGeos(scope).map((g) => ({
                    type: 'line',
                    name: countryName(meta, g),
                    symbolSize: 6,
                    connectNulls: false,
                    data: d.history.map((h) => h.scores.find((x) => x.geo === g)?.score ?? null),
                    lineStyle: { width: g === scope.geo ? 3 : 2, color: geoColor(g, scope.geo, scope.compare), type: g === EU_AGGREGATE ? 'dashed' : 'solid' },
                    itemStyle: { color: geoColor(g, scope.geo, scope.compare) },
                  })),
                }}
              />
            </Section>
          </div>
        );
      }}
    </States>
  );
}

const SEGMENTS: { key: keyof CostStructureRow; name: string; color: string }[] = [
  { key: 'purchasesShare', name: 'Закупки и внешние услуги (оценка)', color: '#c9d0da' },
  { key: 'staffShare', name: 'Персонал', color: '#f47230' },
  { key: 'gosShare', name: 'Валовая прибыль (GOS)', color: '#2f5bea' },
];

export function CostStructureSection() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useCostStructure(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'staffShare', dir: 'desc' });
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);
  const columns: Column<CostStructureRow>[] = [
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    { key: 'purchasesShare', header: th('Закупки', '% оборота'), hint: GLOSSARY.purchasesShare, align: 'r', sortable: true, cell: (r) => <Num v={r.purchasesShare} unit="percent" /> },
    { key: 'staffShare', header: th('Персонал', '% оборота'), hint: GLOSSARY.staffShare, align: 'r', sortable: true, cell: (r) => <Num v={r.staffShare} unit="percent" /> },
    { key: 'gosShare', header: th('Прибыль', '% оборота'), hint: GLOSSARY.gosShare, align: 'r', sortable: true, cell: (r) => <Num v={r.gosShare} unit="percent" /> },
    { key: 'staffToVa', header: th('Персонал / ДС', '%'), hint: GLOSSARY.staffToVa, align: 'r', sortable: true, cell: (r) => <Num v={r.staffToVa} unit="percent" /> },
    { key: 'empPerFirm', header: th('Занятых на фирму', 'чел.'), hint: GLOSSARY.empPerFirm, align: 'r', sortable: true, cell: (r) => <Num v={r.empPerFirm} unit="index" /> },
    { key: 'costPerEmployee', header: th('Затраты на наёмного', '€ в год'), hint: GLOSSARY.costPerEmployee, align: 'r', sortable: true, cell: (r) => <Num v={r.costPerEmployee} unit="eur" /> },
    { key: 'costPerEmployeePps', header: th('То же в ППС', 'с поправкой на цены'), hint: GLOSSARY.costPerEmployeePps, align: 'r', sortable: true, cell: (r) => <Num v={r.costPerEmployeePps} unit="eur" period={r.pliYear ?? ''} /> },
    { key: 'gosPerFirm', header: th('Прибыль на фирму', 'средняя, € в год'), hint: GLOSSARY.gosPerFirm, align: 'r', sortable: true, cell: (r) => <Num v={r.gosPerFirm} unit="eur" /> },
    { key: 'productivity', header: th('Производительность', 'ДС на занятого, €'), hint: GLOSSARY.productivity, align: 'r', sortable: true, cell: (r) => <Num v={r.productivity} unit="eur" /> },
  ];
  return (
    <States q={q} empty={(d) => !d.rows.length}>
      {(d) => {
        const focus = scopeGeos(scope).map((g) => d.rows.find((r) => r.geo === g)).filter((r): r is CostStructureRow => !!r);
        const rows = sortRows(d.rows, sort.key, sort.dir, meta, (r, k) => r[k as keyof CostStructureRow] as number | null);
        return (
          <div className="grid">
            <Section title="Структура затрат: куда уходит каждый евро оборота" sub={`${periodLabel(scope.period)}; доли от чистого оборота, SBS`} foot={d.note}>
              <Chart
                height={Math.max(150, focus.length * 34 + 40)}
                ariaLabel="Структура затрат по странам"
                option={{
                  legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
                  grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number | null) => fmtValue(v, 'percent') },
                  xAxis: { type: 'value', max: 100, axisLabel: { fontSize: 11, formatter: '{value}%' }, splitLine: { lineStyle: { color: '#eef1f5' } } },
                  yAxis: { type: 'category', inverse: true, data: focus.map((r) => countryName(meta, r.geo)), axisTick: { show: false }, axisLine: { show: false } },
                  series: SEGMENTS.map((s) => ({
                    type: 'bar',
                    stack: 'cost',
                    name: s.name,
                    barMaxWidth: 16,
                    itemStyle: { color: s.color, borderColor: '#fff', borderWidth: 1 },
                    label: { show: true, fontSize: 10, color: s.key === 'purchasesShare' ? '#0f1b2a' : '#fff', formatter: (p: { value: number | null }) => (p.value != null && p.value >= 6 ? `${Math.round(p.value)}%` : '') },
                    data: focus.map((r) => (r.vaShare === null ? null : r[s.key])),
                  })),
                }}
              />
            </Section>
            <Section title="Затраты и производительность по странам" sub="ДС — добавленная стоимость">
              <DataTable caption="Структура затрат" columns={columns} rows={rows} rowKey={(r) => r.geo} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} maxHeight={420} />
            </Section>
          </div>
        );
      }}
    </States>
  );
}

import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { useCosts, useMeta } from '../api/hooks.ts';
import type { Costs } from '../api/types.ts';
import { Chart, type ChartOption } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, Section, States } from '../components/ui.tsx';
import { fmtValue, Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { PageHead } from './common.tsx';

type Row = Costs['table'][number];
// Three different measures for one country: fixed categorical slots, legend + table carry identity.
const LINES = [
  { key: 'price', name: 'Цены отрасли', color: '#2f5bea' },
  { key: 'labour', name: 'Стоимость труда', color: '#f47230' },
  { key: 'electricity', name: 'Электроэнергия', color: '#00b894' },
] as const;

function costsOption(s: Costs['series'][number]): ChartOption {
  const periods = [...new Set(LINES.flatMap((l) => s[l.key].map((p) => p.period)))].sort();
  return {
    legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { fontSize: 11 } },
    grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, 'index') },
    xAxis: { type: 'category', data: periods, axisLabel: { fontSize: 11 } },
    yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
    series: LINES.map((l) => {
      const by = new Map(s[l.key].map((p) => [p.period, p.value]));
      return { type: 'line', name: l.name, data: periods.map((p) => by.get(p) ?? null), connectNulls: false, symbolSize: 7, lineStyle: { width: 2, color: l.color }, itemStyle: { color: l.color }, markLine: { silent: true, symbol: 'none', data: [{ yAxis: 100 }], lineStyle: { color: '#c9d0da', type: 'dotted' }, label: { show: false } } };
    }),
  };
}

export function CostsPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useCosts(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'pressure', dir: 'desc' });
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);

  const growth = (v: number | null) => (v === null ? null : v - 100);
  const columns: Column<Row>[] = [
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    { key: 'year', header: 'Год', cell: (r) => <span className="num">{r.year}</span> },
    { key: 'price', header: th('Цены', '% с 2021'), hint: GLOSSARY.pricesGrowth, align: 'r', sortable: true, cell: (r) => <Num v={growth(r.price)} unit="percent" period={r.year} /> },
    { key: 'labour', header: th('Труд', '% с 2021'), hint: GLOSSARY.labourGrowth, align: 'r', sortable: true, cell: (r) => <Num v={growth(r.labour)} unit="percent" period={r.year} /> },
    { key: 'electricity', header: th('Электроэнергия', '% с 2021'), hint: GLOSSARY.electricityGrowth, align: 'r', sortable: true, cell: (r) => <Num v={growth(r.electricity)} unit="percent" period={r.year} /> },
    { key: 'pressure', header: th('Давление на маржу', 'п. п.'), hint: GLOSSARY.pressure, align: 'r', sortable: true, cell: (r) => <Num v={r.pressure} unit="pp" metric="pressure" period={r.year} /> },
  ];

  return (
    <>
      <PageHead title={`Цены и издержки: ${naceName(meta, scope.nace)}`}>
        Успевают ли цены отрасли за стоимостью труда и электроэнергии. Если издержки растут быстрее цен, маржа сжимается. Все ряды приведены к 2021 = 100.
      </PageHead>
      <States q={q} empty={(d) => !d.table.length}>
        {(d) => {
          const primary = d.series.find((s) => s.geo === scope.geo) ?? d.series[0];
          const row = d.table.find((t) => t.geo === scope.geo);
          const eu = d.table.find((t) => t.geo === 'EU27_2020');
          const rows = [...d.table].sort((a, b) => {
            const k = sort.key as keyof Row;
            const av = a[k];
            const bv = b[k];
            if (av === null) return 1;
            if (bv === null) return -1;
            const c = k === 'geo' ? countryName(meta, av as string).localeCompare(countryName(meta, bv as string)) : Number(av) - Number(bv);
            return sort.dir === 'asc' ? c : -c;
          });
          const kpi = (label: string, v: number | null, euV: number | null, metric?: string, unit = 'percent') => (
            <div className="kpi">
              <div className="kpi-label">{label}</div>
              <div className="kpi-value"><Num v={v} unit={unit} metric={metric} period={row?.year} /></div>
              <div className="kpi-ref">ЕС-27: <Num v={euV} unit={unit} /> · {row?.year ?? '—'}</div>
            </div>
          );
          return (
            <div className="grid">
              {!d.priceIndex.exact && <div className="banner warn small">{d.priceIndex.label}. Давление на маржу здесь — ориентир, а не точная оценка.</div>}
              <div className="kpis">
                {kpi('Цены отрасли, % с 2021', growth(row?.price ?? null), growth(eu?.price ?? null))}
                {kpi('Стоимость труда, % с 2021', growth(row?.labour ?? null), growth(eu?.labour ?? null))}
                {kpi('Электроэнергия, % с 2021', growth(row?.electricity ?? null), growth(eu?.electricity ?? null))}
                {kpi('Давление на маржу', row?.pressure ?? null, eu?.pressure ?? null, 'pressure', 'pp')}
              </div>
              <Section
                title={`${countryName(meta, scope.geo)}: цены против издержек, 2021 = 100`}
                sub={[d.priceIndex.label, d.labourIndex.label, d.electricity.label].join(' · ')}
                foot="Электроэнергия — среднее двух полугодий; год без одного из полугодий не показывается."
              >
                {primary ? <Chart height={320} ariaLabel="Цены и издержки" option={costsOption(primary)} /> : <div className="state">Нет данных</div>}
              </Section>
              <Section title="Все страны" sub="Рост с 2021 года до последнего года, где есть и цены, и стоимость труда" foot={`${d.note} Зелёный — цены обгоняют стоимость труда больше чем на 2 п. п., красный — отстают (маржа под давлением).`}>
                <DataTable caption="Давление на маржу" columns={columns} rows={rows} rowKey={(r) => r.geo} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} maxHeight={520} />
              </Section>
            </div>
          );
        }}
      </States>
    </>
  );
}

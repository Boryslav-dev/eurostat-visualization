import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { EU_AGGREGATE } from '@atlas/domain';
import { useMarketSize, useMeta } from '../api/hooks.ts';
import type { MarketSize } from '../api/types.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, periodLabel, Section, States } from '../components/ui.tsx';
import { fmtValue, Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';

type Row = MarketSize['rows'][number];

export function MarketSizeSection() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useMarketSize(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'turnPcPps', dir: 'desc' });
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);

  const columns: Column<Row>[] = [
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    { key: 'turnover', header: th('Оборот отрасли', '€ в год'), hint: GLOSSARY.turnover, align: 'r', sortable: true, cell: (r) => <Num v={r.turnover} unit="eur" /> },
    { key: 'turnPc', header: th('На жителя', '€'), hint: GLOSSARY.turnPc, align: 'r', sortable: true, cell: (r) => <Num v={r.turnPc} unit="eur" /> },
    { key: 'pli', header: th('Уровень цен', 'ЕС = 100'), hint: GLOSSARY.pli, align: 'r', sortable: true, cell: (r) => <Num v={r.pli} unit="index" period={r.pppYear ?? ''} /> },
    { key: 'turnPcPps', header: th('На жителя в ППС', '€ ЕС-27'), hint: GLOSSARY.turnPcPps, align: 'r', sortable: true, cell: (r) => <Num v={r.turnPcPps} unit="eur" period={r.pppYear ?? ''} /> },
    { key: 'aicPcPps', header: th('Потребление на жителя', 'ЕС = 100'), hint: GLOSSARY.aicPcPps, align: 'r', sortable: true, cell: (r) => <Num v={r.aicPcPps} unit="index" metric="aicPcPps" bench={100} period={r.pppYear ?? ''} /> },
    { key: 'gdpPcPps', header: th('ВВП на жителя', 'ЕС = 100'), hint: GLOSSARY.gdpPcPps, align: 'r', sortable: true, cell: (r) => <Num v={r.gdpPcPps} unit="index" metric="gdpPcPps" bench={100} period={r.pppYear ?? ''} /> },
  ];

  return (
    <States q={q} empty={(d) => !d.rows.length}>
      {(d) => {
        const rows = [...d.rows].sort((a, b) => {
          const k = sort.key as keyof Row;
          const av = a[k];
          const bv = b[k];
          if (av === null) return 1;
          if (bv === null) return -1;
          const c = k === 'geo' ? countryName(meta, av as string).localeCompare(countryName(meta, bv as string)) : Number(av) - Number(bv);
          return sort.dir === 'asc' ? c : -c;
        });
        const focus = d.rows.filter((r) => highlighted.has(r.geo) || r.geo === EU_AGGREGATE).sort((a, b) => (b.turnPcPps ?? -1) - (a.turnPcPps ?? -1));
        const pppYear = d.rows.find((r) => r.pppYear)?.pppYear;
        return (
          <div className="grid">
            <Section
              title={`Размер рынка с учётом покупательной способности: ${naceName(meta, scope.nace)}`}
              sub={`${periodLabel(scope.period)}${d.perYear ? ', среднее за год' : ''}; уровень цен ${pppYear ?? '—'}`}
              foot="Евро стоят по-разному в разных странах. ППС (паритет покупательной способности) пересчитывает оборот в цены «как в среднем по ЕС», чтобы рынки можно было сравнивать честно."
            >
              <Chart
                height={Math.max(160, focus.length * 30 + 30)}
                ariaLabel="Оборот отрасли на жителя: евро и ППС"
                option={{
                  legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
                  grid: { left: 8, right: 70, top: 26, bottom: 8, containLabel: true },
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmtValue(v, 'eur') },
                  xAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
                  yAxis: { type: 'category', data: [...focus].reverse().map((r) => countryName(meta, r.geo)), axisTick: { show: false }, axisLine: { show: false } },
                  series: [
                    { type: 'bar', name: 'На жителя, €', barMaxWidth: 10, itemStyle: { color: '#c9d0da' }, data: [...focus].reverse().map((r) => ({ value: r.turnPc, itemStyle: { color: '#c9d0da', borderRadius: [0, 4, 4, 0] } })) },
                    {
                      type: 'bar',
                      name: 'На жителя в ППС',
                      barMaxWidth: 10,
                      itemStyle: { color: '#2f5bea' },
                      data: [...focus].reverse().map((r) => ({ value: r.turnPcPps, itemStyle: { color: geoColor(r.geo, scope.geo, scope.compare), borderRadius: [0, 4, 4, 0] } })),
                      label: { show: true, position: 'right', fontSize: 11, color: '#0f1b2a', formatter: (p: { value: number | null }) => (p.value == null ? 'нет данных' : fmtValue(p.value, 'eur')) },
                    },
                  ],
                }}
              />
            </Section>
            <Section title="Все страны" sub="Оборот, уровень цен и покупательная способность" foot={d.note}>
              <DataTable caption="Размер рынка в ППС" columns={columns} rows={rows} rowKey={(r) => r.geo} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} maxHeight={480} />
            </Section>
          </div>
        );
      }}
    </States>
  );
}

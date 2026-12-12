import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { EU_AGGREGATE } from '@atlas/domain';
import { useBoundaries, useMeta, useTourism } from '../api/hooks.ts';
import type { GeoSeries, Tourism } from '../api/types.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { ChoroplethMap } from '../components/ChoroplethMap.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, Section, States } from '../components/ui.tsx';
import { fmtValue, Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { linesOption, PageHead } from './common.tsx';

type CRow = Tourism['table'][number];
type RRow = Tourism['regions']['rows'][number];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function useSorted<R>(rows: R[], init: string, name: (r: R) => string) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: init, dir: 'desc' });
  const sorted = [...rows].sort((a, b) => {
    const av = (a as Record<string, unknown>)[sort.key];
    const bv = (b as Record<string, unknown>)[sort.key];
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    const c = typeof av === 'string' ? name(a).localeCompare(name(b)) : (av as number) - (bv as number);
    return sort.dir === 'asc' ? c : -c;
  });
  return { sorted, sort, onSort: (key: string) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' })) };
}

export function TourismPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useTourism(scope);
  const country = scope.geo === EU_AGGREGATE ? 'ES' : scope.geo;
  const shapes = useBoundaries('nuts', country);
  const [sel, setSel] = useState<string | null>(null);
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);
  const countries = useSorted(q.data?.table ?? [], 'perCapita', (r) => countryName(meta, r.geo));
  const regions = useSorted(q.data?.regions.rows ?? [], 'perThousand', (r) => r.name);

  const cCols: Column<CRow>[] = [
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    { key: 'year', header: 'Год', cell: (r) => <span className="num">{r.year}</span> },
    { key: 'nights', header: th('Ночёвки', 'за год'), hint: GLOSSARY.nights, align: 'r', sortable: true, cell: (r) => <Num v={r.nights} unit="nights" period={r.year} /> },
    { key: 'perCapita', header: th('На жителя', 'ночёвок'), hint: GLOSSARY.nightsPerCapita, align: 'r', sortable: true, cell: (r) => <Num v={r.perCapita} unit="index" period={r.year} /> },
    { key: 'foreignShare', header: th('Иностранцы', '%'), hint: GLOSSARY.foreignShare, align: 'r', sortable: true, cell: (r) => <Num v={r.foreignShare} unit="percent" period={r.year} /> },
    { key: 'yoy', header: th('К прошлому году', '%'), hint: GLOSSARY.tourYoY, align: 'r', sortable: true, cell: (r) => <Num v={r.yoy} unit="percent" metric="tourYoY" period={r.year} /> },
    { key: 'vs2019', header: th('К 2019', '%'), hint: GLOSSARY.tourVs2019, align: 'r', sortable: true, cell: (r) => <Num v={r.vs2019} unit="percent" metric="tourYoY" period={r.year} /> },
  ];
  const rCols: Column<RRow>[] = [
    { key: 'name', header: 'Регион (NUTS 3)', sortable: true, cell: (r) => <><span className="faint xs">{r.nuts}</span> {r.name}</> },
    { key: 'nights', header: th('Ночёвки', 'за год'), hint: GLOSSARY.nights, align: 'r', sortable: true, cell: (r) => <Num v={r.nights} unit="nights" /> },
    { key: 'perThousand', header: 'На 1000 жителей', hint: GLOSSARY.nightsPerThousand, align: 'r', sortable: true, cell: (r) => <Num v={r.perThousand} unit="persons" /> },
  ];

  return (
    <>
      <PageHead title={`Туризм: ${countryName(meta, scope.geo)}`}>
        Ночёвки в гостиницах, апартаментах и кемпингах: сколько туристов, когда сезон и какие регионы живут туризмом. Полезно для гостиниц, общепита, досуга и розницы.
      </PageHead>
      <States q={q} empty={(d) => !d.table.length}>
        {(d) => {
          const row = d.table.find((t) => t.geo === scope.geo);
          const eu = d.table.find((t) => t.geo === EU_AGGREGATE);
          // EU-27 totals are ~10× a single country: keep it in the table, not on this absolute chart.
          const monthly: GeoSeries[] = d.monthly.filter((m) => m.geo !== EU_AGGREGATE).map((m) => ({ geo: m.geo, adjustment: 'NSA', dataset: 'tour_occ_nim', points: m.total.map((p) => ({ ...p, value: p.value === null ? null : p.value / 1e6 })) }));
          const season = d.seasonality.filter((s) => s.months.some((v) => v !== null));
          const values = Object.fromEntries(d.regions.rows.map((r) => [r.nuts, r.perThousand]));
          const kpi = (label: string, v: number | null | undefined, euV: number | null | undefined, unit: string, metric?: string) => (
            <div className="kpi">
              <div className="kpi-label">{label}</div>
              <div className="kpi-value"><Num v={v ?? null} unit={unit} metric={metric} period={row?.year} /></div>
              <div className="kpi-ref">ЕС-27: <Num v={euV ?? null} unit={unit} /> · {row?.year ?? '—'}</div>
            </div>
          );
          return (
            <div className="grid">
              <div className="kpis">
                {kpi('Ночёвки за год', row?.nights, eu?.nights, 'nights')}
                {kpi('Ночёвок на жителя', row?.perCapita, eu?.perCapita, 'index')}
                {kpi('Доля иностранцев, %', row?.foreignShare, eu?.foreignShare, 'percent')}
                {kpi('К прошлому году, %', row?.yoy, eu?.yoy, 'percent', 'tourYoY')}
                {kpi('К 2019, %', row?.vs2019, eu?.vs2019, 'percent', 'tourYoY')}
              </div>
              <div className="grid cols-2">
                <Section title="Ночёвки по месяцам, млн" sub="Все места размещения, без сезонной поправки">
                  <Chart height={300} ariaLabel="Ночёвки по месяцам" option={linesOption(monthly, scope, meta, 'index', { zoom: true })} />
                </Section>
                <Section title="Сезонность" sub={`Доля месяца в годовых ночёвках, %; год ${season[0]?.year ?? '—'}`} foot="Чем выше и уже пик, тем сильнее бизнес зависит от сезона.">
                  <Chart
                    height={300}
                    ariaLabel="Сезонность туризма"
                    option={{
                      legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { fontSize: 11 } },
                      grid: { left: 8, right: 8, top: 30, bottom: 8, containLabel: true },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, 'percent') },
                      xAxis: { type: 'category', data: MONTHS, axisLabel: { fontSize: 11 } },
                      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
                      series: season.map((s) => {
                        const color = geoColor(s.geo, scope.geo, scope.compare);
                        return { type: 'line', name: countryName(meta, s.geo), data: s.months, symbolSize: 6, lineStyle: { width: 2, color, type: s.geo === EU_AGGREGATE ? 'dashed' : 'solid' }, itemStyle: { color } };
                      }),
                    }}
                  />
                </Section>
              </div>
              <div className="grid cols-2">
                <Section title={`Регионы: ночёвки на 1000 жителей, ${d.regions.year ?? '—'}`} sub={countryName(meta, country)} foot="Серым — нет данных. Нажмите на регион, чтобы выделить его в таблице.">
                  <States q={shapes} empty={(g) => !g.features.length}>
                    {(g) => <ChoroplethMap name={`tour-${country}`} geo={g} values={values} format={(v) => fmtValue(v, 'persons')} selected={sel} onSelect={setSel} label={`Туризм по регионам ${country}`} height={420} />}
                  </States>
                </Section>
                <Section title="Регионы" sub={`${d.regions.rows.length} регионов`}>
                  <DataTable caption="Туризм по регионам" columns={rCols} rows={regions.sorted} rowKey={(r) => r.nuts} sort={regions.sort.key} dir={regions.sort.dir} onSort={regions.onSort} onRowClick={(r) => setSel(r.nuts)} selected={sel} maxHeight={420} />
                </Section>
              </div>
              <Section title="Все страны" sub="Последний полный год" foot={d.note}>
                <DataTable caption="Туризм по странам" columns={cCols} rows={countries.sorted} rowKey={(r) => r.geo} sort={countries.sort.key} dir={countries.sort.dir} onSort={countries.onSort} maxHeight={520} />
              </Section>
            </div>
          );
        }}
      </States>
    </>
  );
}

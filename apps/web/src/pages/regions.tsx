import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { EU_AGGREGATE, REGION_GROUPS } from '@atlas/domain';
import { useBoundaries, useMeta, useRegions, useRegionTrend } from '../api/hooks.ts';
import type { RegionRow } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { ChoroplethMap } from '../components/ChoroplethMap.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, periodLabel, ScreenFilters, Section, SelectField, States } from '../components/ui.tsx';
import { WhiteSpots } from './whiteSpots.tsx';
import { RegionSummary } from './regionSummary.tsx';
import { colHeader, fmtValue, Num, th, UNIT_LABEL, Value } from '../lib/format.tsx';
import { median } from '../lib/tone.ts';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { PageHead } from './common.tsx';
import { toCsv } from './csv.ts';

const RMETRICS: { key: string; label: string; unit: string }[] = [
  { key: 'netRate', label: 'Чистый баланс, % активных', unit: 'percent' },
  { key: 'birthRate', label: 'Доля открытий', unit: 'percent' },
  { key: 'deathRate', label: 'Доля закрытий', unit: 'percent' },
  { key: 'density', label: 'Плотность', unit: 'per_1000' },
  { key: 's3', label: 'Выживаемость 3 года', unit: 'percent' },
  { key: 'active', label: 'Активные предприятия', unit: 'enterprises' },
  { key: 'population', label: 'Население', unit: 'persons' },
];

export function RegionsPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [f, setF] = useScreenParams('reg', { group: '', metric: 'netRate', q: '' });
  const [sel, setSel] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'value', dir: 'desc' });
  const country = scope.geo === EU_AGGREGATE ? 'ES' : scope.geo;
  const q = useRegions({ country, nace: f.group ? undefined : scope.nace, group: f.group || undefined, period: scope.period, metric: f.metric });
  const shapes = useBoundaries('nuts', country);
  const regionRef = (k: string) => median((q.data?.rows ?? []).map((r) => r.metrics[k]?.value));
  const trend = useRegionTrend(sel, q.data?.regionGroup ?? null);
  const m = RMETRICS.find((x) => x.key === f.metric) ?? RMETRICS[0]!;
  const fmt = useMemo(() => (v: number) => fmtValue(v, m.unit), [m.unit]);

  const rows = useMemo(() => {
    const needle = f.q.trim().toLowerCase();
    const list = (q.data?.rows ?? []).filter((r) => !needle || r.nuts.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle));
    const val = (r: RegionRow) => (sort.key === 'name' ? r.name : sort.key === 'income' ? (r.income?.value ?? null) : r.metrics[sort.key === 'value' ? f.metric : sort.key]?.value ?? null);
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === 'string' ? va.localeCompare(String(vb)) : (va as number) - (vb as number);
      return sort.dir === 'asc' ? c : -c;
    });
  }, [q.data, f.q, f.metric, sort]);
  const values = useMemo(() => Object.fromEntries((q.data?.rows ?? []).map((r) => [r.nuts, r.metrics[f.metric]?.value ?? null])), [q.data, f.metric]);

  const columns: Column<RegionRow>[] = [
    { key: 'name', header: 'Регион (NUTS 3)', sortable: true, cell: (r) => (<><span className="faint xs">{r.nuts}</span> {r.name}</>) },
    { key: 'value', header: colHeader(m.label, m.unit), hint: GLOSSARY[f.metric], align: 'r', sortable: true, cell: (r) => <Value mv={r.metrics[f.metric]} metric={f.metric} bench={regionRef(f.metric)} refLabel="медианы регионов" /> },
    ...(['active', 'density', 's3'].filter((k) => k !== f.metric).map<Column<RegionRow>>((k) => ({ key: k, header: (() => { const x = RMETRICS.find((y) => y.key === k)!; return colHeader(x.label, x.unit); })(), hint: GLOSSARY[k], align: 'r', sortable: true, cell: (r) => <Value mv={r.metrics[k]} metric={k} bench={regionRef(k)} refLabel="медианы регионов" /> }))),
    { key: 'income', header: th('Доход на жителя', 'PPS, NUTS 2'), hint: GLOSSARY.income, align: 'r', sortable: true, cell: (r) => <Num v={r.income?.value} unit="number" period={r.income ? `${r.income.period}, ${r.income.nuts2}` : ''} /> },
  ];

  const downloadCsv = () => {
    const d = q.data;
    if (!d) return;
    const csv = toCsv(['nuts', 'name', 'region_group', 'period', ...RMETRICS.map((x) => x.key), 'income_pps_nuts2', 'snapshot_id'], d.rows.map((r) => [r.nuts, r.name, d.regionGroup, scope.period, ...RMETRICS.map((x) => r.metrics[x.key]?.value ?? null), r.income?.value ?? null, d.snapshotId]));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `regions-${country}-${d.regionGroup}-${scope.period}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHead title={`Регионы: ${countryName(meta, country)}`} actions={<button className="btn" onClick={downloadCsv} disabled={!q.data}>Скачать CSV</button>}>
        NUTS 3, {periodLabel(scope.period)}. Региональная статистика публикуется по укрупнённым группам NACE.
      </PageHead>
      {scope.geo === EU_AGGREGATE && <div className="banner warn">Для ЕС-27 регионов нет — показана Испания.</div>}
      {q.data?.mappedFrom && !f.group && (
        <div className="banner">
          {scope.nace} → региональная группа {q.data.regionGroup} ({q.data.regionGroupName ?? naceName(meta, q.data.regionGroup ?? '')}). Детальных данных по {scope.nace} на уровне регионов нет.
        </div>
      )}
      {q.data?.note && <div className="banner warn">{q.data.note}</div>}
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField
          id="reg-group"
          label="Региональная группа"
          value={f.group}
          onChange={(group) => setF({ group })}
          options={[{ value: '', label: `Из контекста (${q.data?.regionGroup ?? '…'})` }, ...REGION_GROUPS.map((g) => ({ value: g, label: `${g} — ${naceName(meta, g)}` }))]}
        />
        <SelectField id="reg-metric" label="Показатель" value={f.metric} onChange={(metric) => setF({ metric })} options={RMETRICS.map((x) => ({ value: x.key, label: x.label }))} />
        <div className="field">
          <label htmlFor="reg-q">Поиск региона</label>
          <input id="reg-q" className="input" value={f.q} placeholder="Название или код" onChange={(e) => setF({ q: e.target.value })} />
        </div>
      </ScreenFilters>
      <div className="grid cols-2">
        <Section title={`Карта: ${m.label}`} sub={shapes.data?.version ? `Границы NUTS ${shapes.data.version} · GISCO; серым — нет данных` : undefined}>
          <States q={shapes} empty={(g) => !g.features.length}>
            {(g) => <ChoroplethMap name={`nuts-${country}`} geo={g} values={values} format={fmt} selected={sel} onSelect={setSel} label={`Карта регионов ${country}`} height={420} />}
          </States>
        </Section>
        <Section title={sel ? `Динамика: ${q.data?.rows.find((r) => r.nuts === sel)?.name ?? sel}` : 'Динамика региона'} sub={sel ? undefined : 'Выберите регион на карте или в таблице'}>
          {sel ? (
            <States q={trend} empty={(d) => !d.points.length}>
              {(d) => {
                const pts = d.points.filter((p) => p.period !== 'avg');
                return (
                  <Chart
                    height={300}
                    ariaLabel="Динамика региона"
                    option={{
                      legend: { top: 0, textStyle: { fontSize: 11 } },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, 'percent') },
                      xAxis: { type: 'category', data: pts.map((p) => p.period) },
                      yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } } },
                      series: [
                        { name: 'Открытия, %', type: 'line', data: pts.map((p) => p.metrics.birthRate?.value ?? null), lineStyle: { width: 2, color: '#0e9f8a' }, itemStyle: { color: '#0e9f8a' } },
                        { name: 'Закрытия, %', type: 'line', data: pts.map((p) => p.metrics.deathRate?.value ?? null), lineStyle: { width: 2, color: '#d4493f' }, itemStyle: { color: '#d4493f' } },
                        { name: 'Баланс, %', type: 'bar', barMaxWidth: 18, data: pts.map((p) => p.metrics.netRate?.value ?? null), itemStyle: { color: '#9bb1f4', borderRadius: 3 } },
                      ],
                    }}
                  />
                );
              }}
            </States>
          ) : (
            <div className="state">Регион не выбран</div>
          )}
        </Section>
      </div>
      {sel && <RegionSummary nuts={sel} period={scope.period} onGroup={(group) => setF({ group })} />}
      {q.data && <WhiteSpots data={q.data} onSelect={setSel} />}
      <Section title="Регионы" sub={q.data ? `${q.data.coverage.withValue} из ${q.data.coverage.regions} с данными` : undefined}>
        <States q={q} empty={(d) => !d.rows.length}>
          {() => (
            <DataTable
              caption="Регионы"
              columns={columns}
              rows={rows}
              rowKey={(r) => r.nuts}
              sort={sort.key}
              dir={sort.dir}
              onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
              onRowClick={(r) => setSel(r.nuts)}
              selected={sel}
              maxHeight={480}
            />
          )}
        </States>
      </Section>
    </>
  );
}

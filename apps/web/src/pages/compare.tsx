import { useState } from 'react';
import { useCompare, useMeta, useSummary } from '../api/hooks.ts';
import { apiUrl } from '../api/client.ts';
import type { MarketRow, MetricDef } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { Check, countryName, naceName, periodLabel, ScreenFilters, Section, Seg, SelectField, States } from '../components/ui.tsx';
import { UNIT_LABEL, fmtValue, Value } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { metricOptions, PageHead, withUnit } from './common.tsx';

const GROUPS: { key: MetricDef['group']; label: string }[] = [
  { key: 'demography', label: 'Демография' },
  { key: 'finance', label: 'Финансы' },
  { key: 'survival', label: 'Выживаемость' },
  { key: 'growth', label: 'Рост' },
  { key: 'structure', label: 'Структура' },
  { key: 'environment', label: 'Среда' },
];
const DEFAULT_GROUPS = 'demography,finance,survival,growth';

export function ComparePage() {
  const { data: meta } = useMeta();
  const [scope, setScope] = useScope();
  const [f, setF] = useScreenParams('cmp', { mode: 'country', sort: 'netRate', dir: 'desc', groups: DEFAULT_GROUPS, chart: 'margin' });
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const mode = f.mode === 'sector' ? 'sector' : 'country';
  const dir = f.dir === 'asc' ? 'asc' : 'desc';
  const cursor = cursors[cursors.length - 1] ?? null;
  const euRef = useSummary(scope).data?.eu?.metrics;
  const q = useCompare({ mode, geo: scope.geo, nace: scope.nace, period: scope.period, sort: f.sort, dir, limit: 50, cursor });
  const groups = f.groups.split(',').filter(Boolean);
  const metrics = (meta?.metrics ?? []).filter((m) => groups.includes(m.group));
  const chartDef = meta?.metrics.find((m) => m.key === f.chart);
  const reset = () => setCursors([null]);
  const highlighted = new Set([scope.geo, ...scope.compare]);

  const columns: Column<MarketRow>[] = [
    {
      key: mode === 'country' ? 'geo' : 'nace',
      header: mode === 'country' ? 'Страна' : 'Отрасль',
      sortable: true,
      sticky: true,
      group: ' ',
      cell: (r) =>
        mode === 'country' ? (
          <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span>
        ) : (
          <button className="btn ghost" style={{ padding: 0, textAlign: 'left', whiteSpace: 'normal' }} onClick={() => setScope({ nace: r.nace })} title="Сделать отраслью контекста">
            <span className="faint xs">{r.nace}</span> {naceName(meta, r.nace)}
          </button>
        ),
    },
    ...metrics.map<Column<MarketRow>>((m) => ({
      key: m.key,
      group: GROUPS.find((g) => g.key === m.group)?.label,
      header: (
        <span title={m.description}>
          {m.short} <span className="unit">{UNIT_LABEL[m.unit]}</span>
        </span>
      ),
      align: 'r',
      sortable: true,
      cell: (r) => <Value mv={r.metrics[m.key]} metric={m.key} bench={mode === 'country' ? euRef?.[m.key]?.value : undefined} />,
    })),
  ];

  const csv = apiUrl('/exports/markets.csv', { mode, geo: scope.geo, nace: scope.nace, period: scope.period, sort: f.sort, dir, metrics: metrics.map((m) => m.key).join(',') });

  return (
    <>
      <PageHead
        title={mode === 'country' ? `Страны: ${naceName(meta, scope.nace)}` : `Отрасли: ${countryName(meta, scope.geo)}`}
        actions={
          <a className="btn" href={csv} download>
            Скачать CSV
          </a>
        }
      >
        {periodLabel(scope.period)}. Пустое значение — нет данных у источника, а не ноль. Сортировка по любому столбцу.
      </PageHead>
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <div className="field">
          <span className="field-label">Что сравниваем</span>
          <Seg
            label="Режим сравнения"
            value={mode}
            onChange={(v) => {
              reset();
              setF({ mode: v });
            }}
            options={[
              { value: 'country', label: 'Страны по отрасли' },
              { value: 'sector', label: 'Отрасли в стране' },
            ]}
          />
        </div>
        <div className="field">
          <span className="field-label">Группы столбцов</span>
          {GROUPS.map((g) => (
            <Check
              key={g.key}
              label={g.label}
              checked={groups.includes(g.key)}
              onChange={(on) => setF({ groups: (on ? [...groups, g.key] : groups.filter((x) => x !== g.key)).join(',') || DEFAULT_GROUPS })}
            />
          ))}
        </div>
        <SelectField id="cmp-chart" label="Показатель на графике" value={f.chart} onChange={(chart) => setF({ chart })} options={metricOptions(meta)} />
      </ScreenFilters>

      <div className="grid">
        <Section title={chartDef ? withUnit(chartDef.label, chartDef.unit) : f.chart} sub={mode === 'country' ? 'Выбранные страны выделены цветом' : 'Отрасли текущей страницы таблицы'}>
          <States q={q} empty={(d) => !d.rows.length}>
            {(d) => {
              const rows = d.rows.filter((r) => r.metrics[f.chart]?.value != null).sort((a, b) => b.metrics[f.chart]!.value! - a.metrics[f.chart]!.value!);
              const unit = chartDef?.unit ?? 'percent';
              return (
                <Chart
                  height={260}
                  ariaLabel={`${chartDef?.label} по ${mode === 'country' ? 'странам' : 'отраслям'}`}
                  option={{
                    grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
                    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, unit) },
                    xAxis: { type: 'category', data: rows.map((r) => (mode === 'country' ? r.geo : r.nace)), axisLabel: { fontSize: 10, interval: 0, rotate: rows.length > 24 || (typeof window !== 'undefined' && window.innerWidth < 700 && rows.length > 10) ? 60 : 0 } },
                    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } } },
                    series: [
                      {
                        type: 'bar',
                        barMaxWidth: 22,
                        data: rows.map((r) => ({
                          value: r.metrics[f.chart]!.value,
                          itemStyle: { borderRadius: [4, 4, 0, 0], color: mode === 'country' ? (r.geo === scope.geo ? '#2f5bea' : highlighted.has(r.geo) ? '#f47230' : '#c9d0da') : r.nace === scope.nace ? '#2f5bea' : '#9bb1f4' },
                        })),
                      },
                    ],
                  }}
                />
              );
            }}
          </States>
        </Section>
        <Section
          title="Таблица"
          sub={q.data ? `${q.data.total} строк` : undefined}
          foot="Зелёный — лучше, красный — хуже; стрелка ▲▼ — выше или ниже ЕС-27 / нуля. Динамика (баланс, рост) — относительно нуля, уровни (маржа, доли открытий и закрытий, выживаемость) — относительно ЕС-27; в пределах ±10% цвет не меняется. Флаги над числом: p — предварительные, e — оценка, b — разрыв ряда. Наведите на значение, чтобы увидеть источник и период."
        >
          <States q={q} empty={(d) => !d.rows.length}>
            {(d) => (
              <>
                <DataTable
                  caption="Сравнение"
                  columns={columns}
                  rows={d.rows}
                  rowKey={(r) => `${r.geo}|${r.nace}`}
                  sort={f.sort}
                  dir={dir}
                  maxHeight={560}
                  onSort={(key) => {
                    reset();
                    setF(key === f.sort ? { dir: dir === 'desc' ? 'asc' : 'desc' } : { sort: key, dir: key === 'geo' || key === 'nace' ? 'asc' : 'desc' });
                  }}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn" disabled={cursors.length <= 1} onClick={() => setCursors((c) => c.slice(0, -1))}>
                    Назад
                  </button>
                  <button className="btn" disabled={!d.nextCursor} onClick={() => setCursors((c) => [...c, d.nextCursor])}>
                    Дальше
                  </button>
                </div>
              </>
            )}
          </States>
        </Section>
      </div>
    </>
  );
}

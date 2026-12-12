import { useMemo } from 'react';
import { useBoundaries, useCompare, useMeta, useSummary } from '../api/hooks.ts';
import type { MarketRow, MV } from '../api/types.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { ChoroplethMap } from '../components/ChoroplethMap.tsx';
import { countryName, naceName, periodLabel, ScreenFilters, Section, SelectField, States } from '../components/ui.tsx';
import { fmtValue, Value } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { barsOption, linesOption, metricOptions, PageHead, seriesNote, withUnit } from './common.tsx';

const EUROPE: [[number, number], [number, number]] = [[-11, 71], [34, 35]];
const KPI_KEYS = ['active', 'netRate', 'margin', 'density', 'realGrowth'] as const;

function Kpi({ label, mv, eu, signed }: { label: string; mv: MV | undefined; eu: MV | undefined; signed?: boolean }) {
  const v = mv?.value ?? null;
  const cls = signed && v !== null ? (v > 0 ? 'delta-up' : v < 0 ? 'delta-down' : '') : '';
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${cls}`}>
        <Value mv={mv} />
      </div>
      <div className="kpi-ref">
        ЕС-27: <Value mv={eu} /> <span className="faint">· {mv?.period ?? ''}</span>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [f, setF] = useScreenParams('ov', { metric: 'netRate' });
  const summary = useSummary(scope);
  const all = useCompare({ mode: 'country', geo: scope.geo, nace: scope.nace, period: scope.period, sort: f.metric, dir: 'desc', limit: 100 });
  const countries = useBoundaries('countries');
  const def = meta?.metrics.find((m) => m.key === f.metric);
  const unit = def?.unit ?? 'percent';

  const mapValues = useMemo(() => Object.fromEntries((all.data?.rows ?? []).map((r) => [r.geo, r.metrics[f.metric]?.value ?? null])), [all.data, f.metric]);
  const fmt = useMemo(() => (v: number) => fmtValue(v, unit), [unit]);

  return (
    <>
      <PageHead title={naceName(meta, scope.nace)}>
        {countryName(meta, scope.geo)}, {periodLabel(scope.period)}. Сравнение с выбранными странами и ЕС-27.
      </PageHead>
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField id="ov-metric" label="Показатель для графиков и карты" value={f.metric} onChange={(metric) => setF({ metric })} options={metricOptions(meta)} />
      </ScreenFilters>

      <States q={summary} height={96}>
        {(d) => (
          <div className="kpis">
            {KPI_KEYS.map((k) => {
              const m = meta?.metrics.find((x) => x.key === k);
              return <Kpi key={k} label={m ? withUnit(m.label, m.unit) : k} mv={d.primary.metrics[k]} eu={d.eu?.metrics[k]} signed={k === 'netRate' || k === 'realGrowth'} />;
            })}
          </div>
        )}
      </States>

      <div className="grid cols-2">
        <Section title={def ? withUnit(def.label, def.unit) : f.metric} sub={def?.description}>
          <States q={summary}>
            {(d) => {
              const rows: MarketRow[] = [d.primary, ...d.compare, ...(d.eu ? [d.eu] : [])];
              return <Chart option={barsOption(rows, f.metric, unit, scope, meta)} height={Math.max(160, rows.length * 34)} ariaLabel={`${def?.label}: сравнение стран`} />;
            }}
          </States>
        </Section>
        <Section title="Реальная динамика, индекс 2021 = 100" sub="Годовой индекс объёма STS по отрасли">
          <States q={summary} empty={(d) => !d.realIndex.some((s) => s.points.length)}>
            {(d) => (
              <>
                <Chart option={linesOption(d.realIndex, scope, meta, 'index', { base100: true })} ariaLabel="Индекс объёма по странам" />
                <div className="section-foot">{seriesNote(d.realIndex)}</div>
              </>
            )}
          </States>
        </Section>
        <Section title={`Карта: ${def?.short ?? f.metric}`} sub="Страны каталога; серым — нет данных">
          <States q={countries} empty={(g) => !g.features.length}>
            {(g) => <ChoroplethMap name="countries" geo={g} values={mapValues} format={fmt} label={`Карта стран: ${def?.label}`} selected={scope.geo} bounds={EUROPE} />}
          </States>
        </Section>
        <Section title="Плотность и маржа" sub="Все страны каталога; ЕС-27 — пунктир">
          <States q={all}>
            {(d) => {
              const eu = summary.data?.eu;
              const pts = d.rows.filter((r) => r.metrics.density?.value !== null && r.metrics.margin?.value !== null);
              return (
                <Chart
                  height={300}
                  ariaLabel="Плотность предприятий и маржа по странам"
                  option={{
                    grid: { left: 8, right: 40, top: 24, bottom: 30, containLabel: true },
                    tooltip: { trigger: 'item', formatter: (p: { data: { name: string; value: [number, number] } }) => `${p.data.name}<br/>Плотность: ${fmtValue(p.data.value[0], 'per_1000')}<br/>Маржа: ${fmtValue(p.data.value[1], 'percent')}` },
                    xAxis: { type: 'value', name: 'Плотность, на 1000 жит.', nameLocation: 'middle', nameGap: 26, scale: true, splitLine: { lineStyle: { color: '#eef1f5' } } },
                    yAxis: { type: 'value', name: 'Маржа, %', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } } },
                    series: [
                      {
                        type: 'scatter',
                        symbolSize: (_: unknown, p: { data: { hl: boolean } }) => (p.data.hl ? 13 : 9),
                        data: pts.map((r) => {
                          const hl = r.geo === scope.geo || scope.compare.includes(r.geo);
                          return {
                            name: countryName(meta, r.geo),
                            value: [r.metrics.density!.value, r.metrics.margin!.value],
                            hl,
                            itemStyle: { color: hl ? geoColor(r.geo, scope.geo, scope.compare) : '#c9d0da', borderColor: '#fff', borderWidth: 2 },
                            label: { show: hl, formatter: r.geo, position: 'right', fontSize: 11, color: '#0f1b2a' },
                          };
                        }),
                        markLine:
                          eu?.metrics.margin?.value != null
                            ? { silent: true, symbol: 'none', lineStyle: { color: '#8a94a3', type: 'dashed' }, label: { formatter: 'ЕС-27', fontSize: 10 }, data: [{ yAxis: eu.metrics.margin.value }] }
                            : undefined,
                      },
                    ],
                  }}
                />
              );
            }}
          </States>
        </Section>
      </div>
    </>
  );
}

import type { ReactNode } from 'react';
import { useMeta } from '../api/hooks.ts';
import type { GeoSeries, MarketRow, Meta, MetricDef } from '../api/types.ts';
import { geoColor, type ChartOption } from '../components/Chart.tsx';
import { countryName } from '../components/ui.tsx';
import { fmtValue, UNIT_LABEL } from '../lib/format.tsx';
import type { Scope } from '../state/scope.ts';

export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions}
    </div>
  );
}

export function useMetric(key: string): MetricDef | undefined {
  return useMeta().data?.metrics.find((m) => m.key === key);
}

export const metricOptions = (meta: Meta | undefined, filter?: (m: MetricDef) => boolean) =>
  (meta?.metrics ?? []).filter((m) => !filter || filter(m)).map((m) => ({ value: m.key, label: m.label }));

export const withUnit = (label: string, unit: string) => (!UNIT_LABEL[unit] || label.includes(UNIT_LABEL[unit]!) || label.includes(',') ? label : `${label}, ${UNIT_LABEL[unit]}`);

/** Horizontal bars for one metric across scope geos; nulls are listed as "нет данных", not drawn as 0. */
export function barsOption(rows: MarketRow[], key: string, unit: string, scope: Scope, meta: Meta | undefined): ChartOption {
  const ordered = [...rows].reverse();
  return {
    grid: { left: 8, right: 60, top: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'item', valueFormatter: (v: number) => fmtValue(v, unit) },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
    yAxis: { type: 'category', data: ordered.map((r) => countryName(meta, r.geo)), axisTick: { show: false }, axisLine: { show: false } },
    series: [
      {
        type: 'bar',
        barMaxWidth: 18,
        data: ordered.map((r) => {
          const v = r.metrics[key]?.value ?? null;
          return { value: v, itemStyle: { color: geoColor(r.geo, scope.geo, scope.compare), borderRadius: [0, 4, 4, 0] } };
        }),
        label: { show: true, position: 'right', fontSize: 11, color: '#0f1b2a', formatter: (p: { value: number | null }) => (p.value === null || p.value === undefined ? 'нет данных' : fmtValue(p.value, unit)) },
      },
    ],
  };
}

/** Lines per geo on a shared period axis (gaps stay gaps). */
export function linesOption(series: GeoSeries[], scope: Scope, meta: Meta | undefined, unit: string, opts: { zoom?: boolean; base100?: boolean } = {}): ChartOption {
  const periods = [...new Set(series.flatMap((s) => s.points.map((p) => p.period)))].sort();
  return {
    legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { fontSize: 11 } },
    grid: { left: 8, right: 16, top: 30, bottom: opts.zoom ? 40 : 8, containLabel: true },
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, unit) },
    xAxis: { type: 'category', data: periods, boundaryGap: false, axisLabel: { fontSize: 11 } },
    yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
    dataZoom: opts.zoom ? [{ type: 'slider', height: 18, bottom: 6 }, { type: 'inside' }] : undefined,
    series: series
      .filter((s) => s.points.some((p) => p.value !== null))
      .map((s) => {
        const byP = new Map(s.points.map((p) => [p.period, p.value]));
        const color = geoColor(s.geo, scope.geo, scope.compare);
        return {
          type: 'line',
          name: countryName(meta, s.geo),
          data: periods.map((p) => byP.get(p) ?? null),
          connectNulls: false,
          showSymbol: periods.length <= 12,
          symbolSize: 6,
          lineStyle: { width: 2, color, type: s.geo === 'EU27_2020' ? 'dashed' : 'solid' },
          itemStyle: { color },
          markLine: opts.base100 ? { silent: true, symbol: 'none', data: [{ yAxis: 100 }], lineStyle: { color: '#c9d0da', type: 'dotted' }, label: { show: false } } : undefined,
        };
      }),
  };
}

export const seriesNote = (s: GeoSeries[]) => {
  const ds = [...new Set(s.map((x) => x.dataset).filter(Boolean))];
  const adj = [...new Set(s.map((x) => x.adjustment).filter(Boolean))];
  const ADJ: Record<string, string> = { SCA: 'с поправкой на сезон и календарь', CA: 'с календарной поправкой', NSA: 'без сезонной поправки', unspecified: 'корректировка не указана (снимок 3.0)' };
  return [ds.length ? `Источник: ${ds.join(', ')}` : '', adj.length ? adj.map((a) => ADJ[a!] ?? a).join('; ') : ''].filter(Boolean).join('. ');
};

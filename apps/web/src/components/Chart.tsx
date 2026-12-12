import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, MapChart, ScatterChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([BarChart, LineChart, ScatterChart, MapChart, GridComponent, TooltipComponent, LegendComponent, VisualMapComponent, DataZoomComponent, MarkLineComponent, CanvasRenderer]);

export { echarts };
export type ChartOption = EChartsCoreOption;

const BASE: EChartsCoreOption = {
  textStyle: { fontFamily: 'Inter Variable, Inter, system-ui, sans-serif', color: '#4d5a6b' },
  animationDuration: 250,
  grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
  tooltip: { trigger: 'axis', borderColor: '#e2e6ec', textStyle: { color: '#0f1b2a', fontSize: 12 } },
};

export function Chart({ option, height = 260, ariaLabel, onClick }: { option: ChartOption; height?: number; ariaLabel: string; onClick?: (p: { name?: string; data?: unknown }) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const click = useRef(onClick);
  click.current = onClick;

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: 'canvas' });
    inst.current = c;
    c.on('click', (p) => click.current?.(p as { name?: string; data?: unknown }));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      inst.current = null;
    };
  }, []);

  useEffect(() => {
    inst.current?.setOption({ ...BASE, ...option }, { notMerge: true });
  }, [option]);

  return <div ref={el} role="img" aria-label={ariaLabel} style={{ height, width: '100%' }} />;
}

/** Series colour follows the entity: primary, compare slots by position in the compare list, EU grey. */
// Validated categorical order; slots 8–10 repeat earlier hues and rely on direct labels/legend (never colour alone).
export const SERIES = ['#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647', '#8a5a12', '#0f6e8c', '#b03a8e'];
export function geoColor(geo: string, primary: string, compare: string[]): string {
  if (geo === primary) return '#2f5bea';
  if (geo === 'EU27_2020') return '#8a94a3';
  const i = compare.filter((g) => g !== primary).indexOf(geo);
  return i >= 0 ? SERIES[i % SERIES.length]! : '#b6bec9';
}

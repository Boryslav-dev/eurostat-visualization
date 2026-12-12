import { useEffect, useRef, useState } from 'react';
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

type Opt = { legend?: { show?: boolean; type?: string; top?: unknown }; grid?: { top?: unknown } | unknown[] };

/** Extra grid offset needed when a top legend wraps onto more lines than the grid top allows (measured after render). */
function legendOverflow(c: echarts.ECharts, option: ChartOption): number {
  const o = option as Opt;
  const lg = o.legend;
  if (!lg || lg.show === false || lg.type === 'scroll' || Array.isArray(o.grid)) return 0;
  const legendTop = typeof lg.top === 'number' ? lg.top : 0;
  const gridTop = typeof (o.grid as { top?: unknown } | undefined)?.top === 'number' ? ((o.grid as { top: number }).top) : 28;
  const model = (c as unknown as { getModel: () => { getComponent: (t: string) => unknown } }).getModel().getComponent('legend');
  const view = model ? (c as unknown as { getViewOfComponentModel: (m: unknown) => { group: { getBoundingRect: () => { height: number } } } | undefined }).getViewOfComponentModel(model) : undefined;
  const h = view?.group.getBoundingRect().height ?? 0;
  return Math.max(0, Math.ceil(legendTop + h + 10 - gridTop));
}

export function Chart({ option, height = 260, ariaLabel, onClick }: { option: ChartOption; height?: number; ariaLabel: string; onClick?: (p: { name?: string; data?: unknown }) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const click = useRef(onClick);
  const opt = useRef(option);
  const [extra, setExtra] = useState(0);
  click.current = onClick;
  opt.current = option;

  const fit = (c: echarts.ECharts) => {
    const add = legendOverflow(c, opt.current);
    const g = (opt.current as Opt).grid as { top?: unknown } | undefined;
    if (add > 0) c.setOption({ grid: { top: (typeof g?.top === 'number' ? g.top : 28) + add } });
    setExtra(add);
  };

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: 'canvas' });
    inst.current = c;
    c.on('click', (p) => click.current?.(p as { name?: string; data?: unknown }));
    let w = el.current.clientWidth;
    const ro = new ResizeObserver(() => {
      c.resize();
      // Legend wrapping depends on width only: re-measure when the width changes.
      if (el.current && el.current.clientWidth !== w) {
        w = el.current.clientWidth;
        c.setOption({ ...BASE, ...opt.current }, { notMerge: true });
        fit(c);
      }
    });
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      inst.current = null;
    };
  }, []);

  useEffect(() => {
    const c = inst.current;
    if (!c) return;
    c.setOption({ ...BASE, ...option }, { notMerge: true });
    fit(c);
  }, [option]);

  return <div ref={el} role="img" aria-label={ariaLabel} style={{ height: height + extra, width: '100%' }} />;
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

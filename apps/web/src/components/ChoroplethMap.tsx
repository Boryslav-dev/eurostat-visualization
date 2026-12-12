import { useMemo } from 'react';
import type { Boundaries } from '../api/types.ts';
import { Chart, echarts } from './Chart.tsx';

const registered = new Set<string>();

/** Sequential single-hue choropleth. Regions without data stay neutral grey (null ≠ 0). */
export function ChoroplethMap({
  name,
  geo,
  values,
  format,
  selected,
  onSelect,
  height = 380,
  label,
  bounds,
}: {
  name: string;
  geo: Boundaries;
  values: Record<string, number | null>;
  format: (v: number) => string;
  selected?: string | null;
  onSelect?: (code: string) => void;
  height?: number;
  label: string;
  bounds?: [[number, number], [number, number]];
}) {
  const mapName = `${name}:${geo.features.length}:${geo.features[0]?.id ?? ''}`;
  if (!registered.has(mapName)) {
    echarts.registerMap(mapName, {
      type: 'FeatureCollection',
      features: geo.features.map((f) => ({ ...f, properties: { ...f.properties, name: f.id } })),
    } as never);
    registered.add(mapName);
  }
  const names = useMemo(() => Object.fromEntries(geo.features.map((f) => [f.id, f.properties.name])), [geo]);
  const nums = Object.values(values).filter((v): v is number => v !== null && Number.isFinite(v));
  const min = nums.length ? Math.min(...nums) : 0;
  const max = nums.length ? Math.max(...nums) : 1;
  const option = useMemo(
    () => ({
      tooltip: {
        trigger: 'item',
        formatter: (p: { name: string; value: number }) => `${names[p.name] ?? p.name}<br/><b>${Number.isFinite(p.value) ? format(p.value) : 'нет данных'}</b>`,
      },
      visualMap: {
        min,
        max: max === min ? min + 1 : max,
        calculable: false,
        orient: 'horizontal',
        left: 8,
        bottom: 4,
        itemWidth: 10,
        itemHeight: 120,
        text: [format(max), format(min)],
        textStyle: { fontSize: 11, color: '#4d5a6b' },
        inRange: { color: ['#dfe7fd', '#9bb1f4', '#5a7fee', '#2f5bea', '#1c3a9e'] },
      },
      series: [
        {
          type: 'map',
          map: mapName,
          roam: true,
          ...(bounds ? { boundingCoords: bounds } : {}),
          selectedMode: 'single',
          itemStyle: { areaColor: '#eceff3', borderColor: '#ffffff', borderWidth: 0.6 },
          emphasis: { label: { show: false }, itemStyle: { areaColor: '#f2a600' } },
          select: { label: { show: false }, itemStyle: { areaColor: '#f47230', borderColor: '#0f1b2a', borderWidth: 1.2 } },
          data: Object.entries(values)
            .filter(([, v]) => v !== null)
            .map(([code, v]) => ({ name: code, value: v, selected: code === selected })),
        },
      ],
    }),
    [mapName, values, selected, min, max, names, format, bounds],
  );
  return (
    <>
      <Chart option={option} height={height} ariaLabel={label} onClick={(p) => p.name && onSelect?.(p.name)} />
      {onSelect && (
        <label className="sr-only">
          Выбрать регион
          <select value={selected ?? ''} onChange={(e) => onSelect(e.target.value)}>
            <option value="">—</option>
            {geo.features.map((f) => (
              <option key={f.id} value={f.id}>
                {f.properties.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {geo.attribution && <div className="xs faint">{geo.attribution}</div>}
    </>
  );
}

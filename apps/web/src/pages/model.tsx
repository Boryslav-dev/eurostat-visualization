import { useDeferredValue, useState } from 'react';
import { fmtEur, fmtNum, MODEL_DEFAULTS, type ScenarioParams } from '@atlas/domain';
import { useCostStructure, useMeta, useModel } from '../api/hooks.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { countryName, naceName, NumberField, periodLabel, ScreenFilters, Section, States } from '../components/ui.tsx';
import { reasonText, Value } from '../lib/format.tsx';
import { usePersistentState } from '../state/persist.ts';
import { useScope } from '../state/scope.ts';
import { PageHead } from './common.tsx';

const FIELDS: { key: keyof ScenarioParams; label: string; suffix: string }[] = [
  { key: 'price', label: 'Средний чек', suffix: '€' },
  { key: 'varcost', label: 'Переменные затраты на заказ', suffix: '€' },
  { key: 'volume', label: 'Заказов в месяц', suffix: 'шт.' },
  { key: 'monthly', label: 'Постоянные расходы в месяц', suffix: '€' },
  { key: 'capital', label: 'Собственный капитал', suffix: '€' },
  { key: 'entry', label: 'Стартовые вложения', suffix: '€' },
  { key: 'buffer', label: 'Резерв на месяцы постоянных расходов', suffix: 'мес.' },
];

export function ModelPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  // Scenario inputs persist across context changes and reloads.
  const [p, setP] = usePersistentState<ScenarioParams>('model', { ...MODEL_DEFAULTS });
  const params = useDeferredValue(p);
  const valid = Object.values(params).every((v) => Number.isFinite(v) && v >= 0);
  const q = useModel(scope, params, valid);
  const cs = useCostStructure(scope);
  const avg = cs.data?.rows.find((r) => r.geo === scope.geo);
  const [presetNote, setPresetNote] = useState<string | null>(null);
  const canPreset = !!avg && avg.turnoverPerFirm !== null && avg.staffCostPerFirm !== null && avg.purchasesShare !== null && p.price > 0;
  // Average firm of the industry in the country: purchases scale with sales (variable), personnel is fixed; the user's average ticket is kept.
  const applyAverage = () => {
    if (!canPreset) return;
    const volume = Math.max(1, Math.round(avg.turnoverPerFirm! / 12 / p.price));
    const varcost = Math.round(p.price * avg.purchasesShare!) / 100;
    const monthly = Math.round(avg.staffCostPerFirm! / 12);
    setP((prev) => ({ ...prev, volume, varcost, monthly }));
    setPresetNote(
      `Подставлена средняя фирма отрасли (${countryName(meta, scope.geo)}, ${periodLabel(scope.period)}): оборот ${fmtEur(avg.turnoverPerFirm! / 12)} в месяц → ${fmtNum(volume)} заказов по ${fmtEur(p.price)}; закупки ${fmtNum(avg.purchasesShare!, 0)}% выручки → ${fmtEur(varcost, 2)} на заказ; персонал ${fmtEur(monthly)} в месяц. Аренда и прочие расходы в статистике входят в закупки — уточните под себя.`,
    );
  };

  return (
    <>
      <PageHead title="Экономика проекта">
        Ваш сценарий против статистики отрасли {naceName(meta, scope.nace)} ({periodLabel(scope.period)}). Ориентир — объём × цена × маржа отрасли; это средняя по стране, а не прогноз.
      </PageHead>
      <ScreenFilters>
        <h2>Параметры сценария</h2>
        {FIELDS.map((f) => (
          <NumberField key={f.key} id={`m-${f.key}`} label={f.label} suffix={f.suffix} min={0} value={p[f.key]} onChange={(v) => setP((prev) => ({ ...prev, [f.key]: v ?? 0 }))} />
        ))}
        <button className="btn" onClick={applyAverage} disabled={!canPreset} title={canPreset ? 'Объём, переменные и постоянные расходы — как у средней фирмы отрасли в стране' : 'Нет структуры затрат для этой страны, отрасли и периода'}>
          Подставить среднюю фирму отрасли
        </button>
        <button className="btn ghost" onClick={() => { setP({ ...MODEL_DEFAULTS }); setPresetNote(null); }}>Вернуть значения по умолчанию</button>
        <p className="xs faint" style={{ margin: 0 }}>Параметры хранятся в этом браузере и не меняются при смене страны или отрасли.</p>
      </ScreenFilters>
      {!valid && <div className="banner warn">Значения не могут быть отрицательными.</div>}
      {presetNote && <div className="banner">{presetNote}</div>}
      <States q={q} height={120}>
        {(d) => {
          const primary = d.benchmarks.find((b) => b.geo === scope.geo) ?? d.benchmarks[0];
          const euMargin = d.benchmarks.find((b) => b.geo === 'EU27_2020')?.margin.value;
          const r = d.result;
          return (
            <>
              <div className="kpis">
                <div className="kpi">
                  <div className="kpi-label">Точка безубыточности, заказов в месяц</div>
                  <div className="kpi-value num" data-testid="break-even">{r.breakEven === null ? <span className="na" title="Цена не покрывает переменные затраты">не достигается</span> : fmtNum(r.breakEven)}</div>
                  <div className="kpi-ref">Маржинальный доход с заказа: {fmtEur(r.unitContribution, 2)}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Прибыль в месяц при {fmtNum(params.volume)} заказах</div>
                  <div className={`kpi-value num ${r.profit > 0 ? 'delta-up' : r.profit < 0 ? 'delta-down' : ''}`} data-testid="profit">{fmtEur(r.profit)}</div>
                  <div className="kpi-ref">Выручка: {fmtEur(r.revenue)}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Ориентир отрасли, {countryName(meta, primary?.geo ?? scope.geo)}</div>
                  <div className="kpi-value num">{primary?.profitAtVolume == null ? <span className="na" title={reasonText(primary?.margin.reason)}>н/д</span> : fmtEur(primary.profitAtVolume, 2)}</div>
                  <div className="kpi-ref">При той же выручке и марже <Value mv={primary?.margin} /></div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Свободный капитал после старта</div>
                  <div className={`kpi-value num ${r.free < 0 ? 'delta-down' : ''}`}>{fmtEur(r.free)}</div>
                  <div className="kpi-ref">Нужно: {fmtEur(r.needed)} (вложения + резерв)</div>
                </div>
              </div>
              <div className="grid cols-2">
                <Section title="Прибыль в месяц в зависимости от числа заказов" sub="Сплошная — ваш сценарий; пунктир — ориентир по марже отрасли в каждой стране">
                  <Chart
                    height={340}
                    ariaLabel="Кривая прибыли сценария и ориентиры стран"
                    option={{
                      legend: { top: 0, textStyle: { fontSize: 11 } },
                      grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v === null || v === undefined ? 'нет данных' : fmtEur(v)) },
                      xAxis: { type: 'value', splitLine: { show: false } },
                      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } } },
                      series: [
                        {
                          type: 'line',
                          name: 'Ваш сценарий',
                          data: d.curve.map((c) => [c.q, c.profit]),
                          showSymbol: false,
                          lineStyle: { width: 3, color: '#0f1b2a' },
                          itemStyle: { color: '#0f1b2a' },
                          markLine: { silent: true, symbol: 'none', lineStyle: { color: '#c9d0da' }, label: { fontSize: 10 }, data: [{ yAxis: 0, label: { show: false } }, { xAxis: params.volume, label: { formatter: 'ваш объём' } }] },
                        },
                        ...d.benchmarks
                          .filter((b) => b.margin.value !== null)
                          .map((b) => ({
                            type: 'line',
                            name: countryName(meta, b.geo),
                            data: b.curve.map((c) => [c.q, c.profit]),
                            showSymbol: false,
                            lineStyle: { width: 2, type: 'dashed', color: geoColor(b.geo, scope.geo, scope.compare) },
                            itemStyle: { color: geoColor(b.geo, scope.geo, scope.compare) },
                          })),
                      ],
                    }}
                  />
                </Section>
                <Section title="Ориентиры по странам" foot={d.note}>
                  <div className="table-wrap">
                    <table className="dt" data-testid="benchmarks">
                      <thead>
                        <tr>
                          <th>Страна</th>
                          <th className="r">Маржа отрасли</th>
                          <th className="r">Прибыль при вашей выручке</th>
                          <th className="r">Средний оборот предприятия в месяц</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.benchmarks.map((b) => (
                          <tr key={b.geo}>
                            <td>{countryName(meta, b.geo)}</td>
                            <td className="r"><Value mv={b.margin} metric="margin" bench={b.geo === 'EU27_2020' ? undefined : euMargin} /></td>
                            <td className="r num">{b.profitAtVolume === null ? <span className="na" title={reasonText(b.margin.reason)}>н/д</span> : fmtEur(b.profitAtVolume, 2)}</td>
                            <td className="r num">{b.avgMonthlyTurnover === null ? <span className="na">н/д</span> : fmtEur(b.avgMonthlyTurnover)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Section>
              </div>
            </>
          );
        }}
      </States>
    </>
  );
}

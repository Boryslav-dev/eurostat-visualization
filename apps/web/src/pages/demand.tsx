import { useDemand, useMeta } from '../api/hooks.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { countryName, naceName, ScreenFilters, Section, SelectField, States } from '../components/ui.tsx';
import { fmtNum } from '@atlas/domain';
import { fmtValue } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { linesOption, PageHead, seriesNote } from './common.tsx';
import { MarketSizeSection } from './marketSize.tsx';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const AGE: Record<string, string> = { TOTAL: 'Всё население', 'Y15-64': '15–64 лет', Y_GE65: '65 лет и старше' };

export function DemandPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [f, setF] = useScreenParams('dem', { coicop: 'TOTAL', from: '2021-01' });
  const q = useDemand(scope, f.coicop);
  const coicopName = meta?.coicop.find((c) => c.code === f.coicop)?.nameRu ?? f.coicop;

  return (
    <>
      <PageHead title={`Спрос и динамика: ${naceName(meta, scope.nace)}`}>
        {countryName(meta, scope.geo)} и страны сравнения. Индексы STS (2021 = 100), потребление домохозяйств и прогноз населения — у каждого блока свой период.
      </PageHead>
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField
          id="dem-coicop"
          label="Категория потребления (COICOP)"
          value={f.coicop}
          onChange={(coicop) => setF({ coicop })}
          options={(meta?.coicop ?? [{ code: 'TOTAL', nameRu: 'Всего' }]).map((c) => ({ value: c.code, label: `${c.code} — ${c.nameRu ?? c.code}` }))}
        />
        <SelectField id="dem-from" label="Месячный ряд с" value={f.from} onChange={(from) => setF({ from })} options={['2021-01', '2022-01', '2023-01', '2024-01', '2025-01'].map((v) => ({ value: v, label: v.slice(0, 4) }))} />
      </ScreenFilters>
      <States q={q} height={300}>
        {(d) => {
          const monthly = d.sts.monthly.map((s) => ({ ...s, points: s.points.filter((p) => p.period >= f.from) }));
          return (
            <div className="grid cols-2">
              <Section title="Месячный индекс объёма, 2021 = 100" sub="STS: производство / продажи / услуги по отрасли">
                {monthly.some((s) => s.points.length) ? <Chart option={linesOption(monthly, scope, meta, 'index', { zoom: true, base100: true })} height={300} ariaLabel="Месячный индекс STS" /> : <div className="state">Для этой отрасли нет месячной статистики STS</div>}
                <div className="section-foot">{seriesNote(monthly)}</div>
              </Section>
              <Section title="Годовой реальный индекс, 2021 = 100" sub="Объём в постоянных ценах">
                {d.sts.annual.some((s) => s.points.length) ? <Chart option={linesOption(d.sts.annual, scope, meta, 'index', { base100: true })} height={300} ariaLabel="Годовой индекс STS" /> : <div className="state">Нет годового ряда</div>}
                <div className="section-foot">{seriesNote(d.sts.annual)}</div>
              </Section>
              <Section title="Сезонность" sub={`Средний месяц = 100; годы ${d.sts.seasonality[0]?.years.join(', ') ?? ''}; ряд без сезонной поправки`}>
                {d.sts.seasonality.some((s) => s.months.some((m) => m.index !== null)) ? (
                  <Chart
                    height={280}
                    ariaLabel="Сезонный профиль по месяцам"
                    option={{
                      legend: { top: 0, textStyle: { fontSize: 11 } },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtNum(v, 1) },
                      xAxis: { type: 'category', data: MONTHS },
                      yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } } },
                      series: d.sts.seasonality
                        .filter((s) => s.months.some((m) => m.index !== null))
                        .map((s) => ({
                          type: 'bar',
                          name: `${countryName(meta, s.geo)} (лет: ${s.months[0]?.n ?? 0})`,
                          barGap: '10%',
                          data: s.months.map((m) => m.index),
                          itemStyle: { color: geoColor(s.geo, scope.geo, scope.compare), borderRadius: [3, 3, 0, 0] },
                        })),
                    }}
                  />
                ) : (
                  <div className="state">Недостаточно полных лет для сезонного профиля</div>
                )}
              </Section>
              <Section title={`Потребление: ${coicopName}`} sub="Реальный рост расходов домохозяйств, % к предыдущему году">
                {d.consumption.growth.some((s) => s.points.length) ? <Chart option={linesOption(d.consumption.growth, scope, meta, 'percent')} height={280} ariaLabel="Реальный рост потребления" /> : <div className="state">Нет данных по категории</div>}
              </Section>
              <Section title="Расходы на жителя, €" sub={`${coicopName}, текущие цены`}>
                <Chart option={linesOption(d.consumption.perCapita, scope, meta, 'eur')} height={260} ariaLabel="Расходы на жителя" />
              </Section>
              <Section title="Доля в расходах домохозяйств, %" sub="Категория / все расходы">
                {f.coicop === 'TOTAL' ? <div className="state">Выберите категорию COICOP</div> : <Chart option={linesOption(d.consumption.share.map((s) => ({ ...s, adjustment: null, dataset: null })), scope, meta, 'percent')} height={260} ariaLabel="Доля категории" />}
              </Section>
              {d.imports && d.imports.rows.some((r) => r.points.length) && (
                <Section title={`Доля импорта: продукт ${d.imports.cpa}`} sub="Импорт / все ресурсы продукта, %">
                  <Chart option={linesOption(d.imports.rows, scope, meta, 'percent')} height={260} ariaLabel="Доля импорта" />
                </Section>
              )}
              <Section title={`Прогноз населения: ${countryName(meta, scope.geo)}`} sub="EUROPOP, базовый сценарий, 2025–2050">
                {d.projection.some((p) => p.points.length) ? (
                  <Chart
                    height={260}
                    ariaLabel="Прогноз населения"
                    option={{
                      legend: { top: 0, textStyle: { fontSize: 11 } },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtValue(v, 'persons') },
                      xAxis: { type: 'category', data: [...new Set(d.projection.flatMap((p) => p.points.map((x) => x.period)))].sort() },
                      yAxis: { type: 'value', scale: true, axisLabel: { formatter: (v: number) => `${fmtNum(v / 1e6, 1)} млн` }, splitLine: { lineStyle: { color: '#eef1f5' } } },
                      series: d.projection.map((p, i) => ({ type: 'line', name: AGE[p.code] ?? p.code, data: p.points.map((x) => x.value), lineStyle: { width: 2, color: ['#2f5bea', '#00b894', '#f47230'][i] }, itemStyle: { color: ['#2f5bea', '#00b894', '#f47230'][i] }, showSymbol: false })),
                    }}
                  />
                ) : (
                  <div className="state">Нет прогноза для страны</div>
                )}
              </Section>
            </div>
          );
        }}
      </States>
      <div style={{ marginTop: 16 }}>
        <MarketSizeSection />
      </div>
    </>
  );
}

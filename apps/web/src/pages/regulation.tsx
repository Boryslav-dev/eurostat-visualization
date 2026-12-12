import { fmtEur, fmtPct } from '@atlas/domain';
import { useMeta, useRegulation } from '../api/hooks.ts';
import type { TaxCell } from '../api/types.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { countryName, ScreenFilters, Section, SelectField, States } from '../components/ui.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { linesOption, PageHead } from './common.tsx';
import { StartSections } from './startBusiness.tsx';

const EIB: Record<string, string> = {
  business: 'Регулирование бизнеса',
  labor: 'Регулирование рынка труда',
  skills: 'Нехватка кадров',
  energy: 'Стоимость энергии',
  uncertainty: 'Неопределённость',
  demand: 'Спрос',
  finance: 'Доступ к финансированию',
  digital: 'Цифровая инфраструктура',
  transport: 'Транспортная инфраструктура',
};

const Tax = ({ c }: { c: TaxCell | null }) =>
  c && c.value !== null ? (
    <span className="num" title={`На ${c.asOf}${c.dataset ? `, ${c.dataset}` : ''}`}>
      {fmtPct(c.value, c.value % 1 ? 1 : 0)}
    </span>
  ) : (
    <span className="na" title="нет данных">н/д</span>
  );

export function RegulationPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [f, setF] = useScreenParams('rg', { wave: '2026' });
  const q = useRegulation(scope, f.wave);

  return (
    <>
      <PageHead title="Открытие бизнеса">Как зарегистрировать компанию, стартовая среда, налоги, стоимость труда и препятствия для инвестиций по опросу EIB. У каждого блока своя дата.</PageHead>
      <StartSections />
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField id="rg-wave" label="Волна опроса EIBIS" value={f.wave} onChange={(wave) => setF({ wave })} options={(q.data?.eib.availableWaves.length ? q.data.eib.availableWaves : ['2024', '2025', '2026']).map((w) => ({ value: w, label: w }))} />
      </ScreenFilters>
      <States q={q} height={300}>
        {(d) => {
          const asOf = (k: 'cit' | 'vat' | 'oecdWedge' | 'citDividend') => [...new Set(d.tax.map((t) => t[k]?.asOf).filter(Boolean))].join(', ');
          const sectionRows = d.labour.rows.filter((r) => r.code === d.labour.section);
          return (
            <div className="grid cols-2">
              <Section title="Налоги" sub={`Прибыль: ${asOf('cit') || '—'} · НДС: ${asOf('vat') || '—'} · клин OECD: ${asOf('oecdWedge') || '—'}`}>
                <div className="table-wrap">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Страна</th>
                        <th className="r">Налог на прибыль</th>
                        <th className="r">Прибыль + дивиденды</th>
                        <th className="r">НДС</th>
                        <th className="r">Налоговый клин OECD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.tax.map((t) => (
                        <tr key={t.geo}>
                          <td>{countryName(meta, t.geo)}</td>
                          <td className="r"><Tax c={t.cit} /></td>
                          <td className="r"><Tax c={t.citDividend} /></td>
                          <td className="r"><Tax c={t.vat} /></td>
                          <td className="r"><Tax c={t.oecdWedge} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
              <Section title={`Стоимость часа труда: ${d.labour.sectionName ?? d.labour.section}`} sub="€/час; неденежная часть — взносы и прочие расходы работодателя">
                <Chart
                  height={Math.max(180, sectionRows.length * 38)}
                  ariaLabel="Стоимость часа труда"
                  option={{
                    legend: { top: 0, textStyle: { fontSize: 11 } },
                    grid: { left: 8, right: 60, top: 28, bottom: 8, containLabel: true },
                    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmtEur(v, 2) },
                    yAxis: { type: 'category', data: [...sectionRows].reverse().map((r) => `${countryName(meta, r.geo)}${r.period ? ` (${r.period})` : ''}`) },
                    xAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef1f5' } } },
                    series: [
                      { name: 'Зарплата', type: 'bar', stack: 'c', barMaxWidth: 18, data: [...sectionRows].reverse().map((r) => (r.hourlyTotal !== null && r.hourlyNonwage !== null ? r.hourlyTotal - r.hourlyNonwage : r.hourlyTotal)), itemStyle: { color: '#2f5bea' } },
                      { name: 'Неденежная часть', type: 'bar', stack: 'c', barMaxWidth: 18, data: [...sectionRows].reverse().map((r) => r.hourlyNonwage), itemStyle: { color: '#9bb1f4', borderRadius: [0, 4, 4, 0] } },
                    ],
                  }}
                />
              </Section>
              <Section title={`Препятствия для инвестиций, EIBIS ${d.eib.wave}`} sub={d.eib.note}>
                <Chart
                  height={360}
                  ariaLabel="Препятствия для инвестиций"
                  option={{
                    legend: { top: 0, textStyle: { fontSize: 11 } },
                    grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
                    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number | null) => (v === null || v === undefined ? 'нет данных' : fmtPct(v, 0)) },
                    yAxis: { type: 'category', data: Object.keys(EIB).reverse().map((k) => EIB[k]) },
                    xAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#eef1f5' } } },
                    series: d.eib.rows.map((r) => ({
                      type: 'bar',
                      name: countryName(meta, r.geo),
                      barMaxWidth: 8,
                      data: Object.keys(EIB).reverse().map((k) => r.barriers[k] ?? null),
                      itemStyle: { color: geoColor(r.geo, scope.geo, scope.compare), borderRadius: [0, 3, 3, 0] },
                    })),
                  }}
                />
              </Section>
              <Section title="Налоговый клин на низкую зарплату, %" sub="Налоги и взносы в стоимости труда, 67% средней зарплаты">
                <Chart option={linesOption(d.lowWageWedge.map((s) => ({ ...s, adjustment: null, dataset: 'earn_nt_taxwedge' })), scope, meta, 'percent')} height={300} ariaLabel="Налоговый клин" />
              </Section>
            </div>
          );
        }}
      </States>
    </>
  );
}

import { Link, useLocation } from 'react-router';
import { useConclusions, useMeta } from '../api/hooks.ts';
import type { ConclusionCard, Conclusions, MarketTypeCard } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { countryName, naceName, periodLabel, Section, States } from '../components/ui.tsx';
import { fmtValue } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { PageHead } from './common.tsx';

const VERDICT: Record<string, string> = { good: 'Плюс', bad: 'Минус', neutral: 'Нейтрально', na: 'Нет данных' };
const GROUPS = ['Спрос', 'Конкуренция', 'Деньги', 'Издержки', 'Риск и среда', 'Экономика страны'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** How to read each indicator — the interpretation table. */
const HOW_TO_READ: [string, string][] = [
  ['Реальный рост оборота', 'Расширяется ли рынок без учёта инфляции'],
  ['Открытия предприятий', 'Насколько отрасль привлекательна для новых участников'],
  ['Закрытия предприятий', 'Насколько отрасль нестабильна'],
  ['Выживаемость за 3 года', 'Насколько устойчивы новые фирмы'],
  ['Маржа (валовая прибыль / оборот)', 'Экономическая привлекательность отрасли'],
  ['Оборот на предприятие', 'Примерный масштаб бизнеса'],
  ['Плотность фирм на 1000 жителей', 'Насколько рынок насыщен конкурентами'],
  ['Доля крупных компаний', 'Придётся ли конкурировать с сетями'],
  ['Расходы населения и покупательная способность', 'Сколько денег у покупателей'],
  ['Налоги и регулирование', 'Сложность ведения и масштабирования'],
  ['Стоимость труда и вакансии', 'Затраты и сложность найма'],
  ['Сезонность', 'Сколько денег нужно на слабые месяцы'],
];

function TypeCard({ t, active }: { t: MarketTypeCard; active: boolean }) {
  return (
    <div className={`type-card t-${t.tone}${active ? ' active' : ''}`}>
      <div className="type-head">
        <span className={`type-badge t-${t.tone}`}>{t.label}</span>
        <span className="faint xs">{t.matched} из {t.available === 4 ? 4 : `${t.available} с данными`}</span>
      </div>
      <ul className="crit">
        {t.criteria.map((c) => (
          <li key={c.label} className={`c-${c.status} ct-${c.tone}`} title={c.detail}>
            <span className="crit-mark" aria-label={c.status === 'yes' ? 'совпадает' : c.status === 'no' ? 'не совпадает' : 'нет данных'}>
              {c.status === 'yes' ? '✓' : c.status === 'no' ? '✕' : '?'}
            </span>
            <span>
              <span className="crit-label">{c.label}</span>
              <span className="crit-detail">{c.status === 'na' ? 'нет данных' : c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {t.note && t.matched >= 2 && <p className="type-note">{t.note}</p>}
    </div>
  );
}

function VCard({ c, search, refLabel }: { c: ConclusionCard; search: string; refLabel: string }) {
  return (
    <article className={`vcard v-${c.verdict}`}>
      <header>
        <h3>{c.title}</h3>
        <span className={`vbadge v-${c.verdict}`}>{VERDICT[c.verdict]}</span>
      </header>
      <p className="vhead">{c.headline}</p>
      <p className="vtext">{c.text}</p>
      {c.facts.some((f) => f.value !== 'н/д' || (f.ref && f.ref !== 'н/д')) && (
        <table className="vfacts">
          {c.facts.some((f) => f.ref) && (
            <thead>
              <tr><th /><th className="r">здесь</th><th className="r">{c.refLabel ?? refLabel}</th></tr>
            </thead>
          )}
          <tbody>
            {c.facts.map((f) => (
              <tr key={f.label}>
                <td>{f.label}</td>
                <td className="r num">{f.value}</td>
                <td className="r num faint">{f.ref ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {c.link && (
        <Link className="vlink" to={{ pathname: c.link, search }}>
          Подробнее
        </Link>
      )}
    </article>
  );
}

function trendOption(d: Conclusions, meta: ReturnType<typeof useMeta>['data']) {
  const g = d.trend.geo;
  const periods = g.firms.map((p) => p.period);
  const line = (name: string, pts: { value: number | null }[], color: string, dashed = false) => ({
    type: 'line',
    name,
    data: pts.map((p) => p.value),
    connectNulls: false,
    symbolSize: 6,
    lineStyle: { width: 2, color, type: dashed ? 'dashed' : 'solid' },
    itemStyle: { color },
  });
  return {
    legend: { top: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 4, textStyle: { fontSize: 11 } },
    grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', valueFormatter: (v: number | null) => (v == null ? 'нет данных' : fmtValue(v, 'index')) },
    xAxis: { type: 'category', data: periods, boundaryGap: false },
    yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: '#eef1f5' } } },
    series: [
      line('Реальный объём рынка', g.volume, '#2f5bea'),
      line('Число фирм', g.firms, '#f47230'),
      line('Рынок на одну фирму', g.perFirm, '#00b894'),
      ...(d.trend.ref ? [line(`Объём рынка, ${countryName(meta, d.trend.ref.geo)}`, d.trend.ref.volume, '#8a94a3', true)] : []),
    ],
  };
}

function seasonOption(s: NonNullable<Conclusions['season']>) {
  return {
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${fmtValue(v, 'index')}% от среднего` },
    xAxis: { type: 'category', data: MONTHS, axisTick: { show: false } },
    yAxis: { type: 'value', min: 0, splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { formatter: '{value}%' } },
    series: [
      {
        type: 'bar',
        barMaxWidth: 18,
        data: s.index.map((v) => ({ value: v, itemStyle: { color: s.threshold !== null && v < s.threshold ? '#c62828' : '#2f5bea', borderRadius: [4, 4, 0, 0] } })),
        markLine:
          s.threshold !== null
            ? { silent: true, symbol: 'none', lineStyle: { color: '#c62828', type: 'dashed' }, label: { formatter: 'порог убытка', fontSize: 10, position: 'insideStartTop' }, data: [{ yAxis: s.threshold }] }
            : undefined,
      },
    ],
  };
}

export function ConclusionsPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useConclusions(scope);
  const { search } = useLocation();

  return (
    <>
      <PageHead title={`Выводы: ${naceName(meta, scope.nace)}`} actions={<button className="btn no-print" onClick={() => window.print()} disabled={!q.data}>Сохранить в PDF</button>}>
        {countryName(meta, scope.geo)}, {periodLabel(scope.period)}. Все показатели в одном месте, переведённые на простой язык. Сравнение — {scope.geo === 'EU27_2020' ? 'с медианой стран' : 'с ЕС-27'}.
      </PageHead>
      <States q={q} height={320}>
        {(d) => {
          const winner = d.types.find((t) => t.key === d.marketType.key);
          return (
            <div className="grid">
              <section className={`verdict-banner t-${winner?.tone ?? 'neutral'}`}>
                <div>
                  <div className="faint xs">Тип рынка</div>
                  <h2>{d.marketType.label}</h2>
                  <p>{d.marketType.summary}</p>
                </div>
                <div className="pm">
                  <div>
                    <h3 className="tone-pos">Плюсы ({d.pluses.length})</h3>
                    <ul>{d.pluses.length ? d.pluses.map((p) => <li key={p.key}>{p.text}</li>) : <li className="faint">нет явных плюсов</li>}</ul>
                  </div>
                  <div>
                    <h3 className="tone-neg">Минусы ({d.minuses.length})</h3>
                    <ul>{d.minuses.length ? d.minuses.map((p) => <li key={p.key}>{p.text}</li>) : <li className="faint">нет явных минусов</li>}</ul>
                  </div>
                </div>
              </section>

              <Section title="На какой тип рынка это похоже" sub="Галочка — признак совпадает у этой страны и отрасли; наведите на строку, чтобы увидеть цифры" foot={d.notes[0]}>
                <div className="type-grid">
                  {d.types.map((t) => (
                    <TypeCard key={t.key} t={t} active={t.key === d.marketType.key} />
                  ))}
                </div>
              </Section>

              {GROUPS.map((g) => {
                const cs = d.cards.filter((c) => c.group === g);
                if (!cs.length) return null;
                return (
                  <Section key={g} title={g}>
                    <div className="vgrid">
                      {cs.map((c) => (
                        <VCard key={c.key} c={c} search={search} refLabel={d.reference} />
                      ))}
                    </div>
                  </Section>
                );
              })}

              <div className="grid cols-2">
                <Section title="Рынок растёт быстрее, чем число конкурентов?" sub={`Индекс, ${d.trend.base} = 100. Зелёная линия растёт — на одну фирму приходится всё больше рынка`}>
                  {d.trend.geo.firms.some((p) => p.value !== null) ? <Chart option={trendOption(d, meta)} height={260} ariaLabel="Объём рынка и число фирм" /> : <p className="faint">Нет рядов за 2021–2024.</p>}
                </Section>
                <Section title="Сезонность и слабые месяцы" sub={d.season ? `${d.season.source}; среднее за ${d.season.years} г.` : undefined} foot={d.season?.threshold != null ? 'Красные месяцы — продажи ниже порога, при котором средняя фирма не покрывает зарплаты (оценка: закупки меняются с выручкой, персонал постоянный).' : undefined}>
                  {d.season ? <Chart option={seasonOption(d.season)} height={260} ariaLabel="Сезонность продаж" /> : <p className="faint">Месячных данных для этой отрасли нет.</p>}
                </Section>
              </div>

              <div className="grid cols-2">
                <Section title="Похожие рынки" sub="Страны, где эта отрасль устроена похоже: можно переносить опыт и смотреть на них как на ориентир">
                  {d.similar.length ? (
                    <ol className="similar">
                      {d.similar.map((s) => (
                        <li key={s.geo}>
                          <b>{countryName(meta, s.geo)}</b>
                          <span className="faint xs"> · близость {Math.round(100 / (1 + s.distance))}%</span>
                          <div className="xs">Похожи: {s.alike.join(', ')}{s.differ.length ? `; отличаются: ${s.differ.join(', ')}` : ''}</div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="faint">Недостаточно показателей для сравнения.</p>
                  )}
                </Section>
                <Section title="Как читать показатели">
                  <table className="dt plain">
                    <thead>
                      <tr><th>Показатель</th><th>Что позволяет понять</th></tr>
                    </thead>
                    <tbody>
                      {HOW_TO_READ.map(([a, b]) => (
                        <tr key={a}><td>{a}</td><td>{b}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </Section>
              </div>

              <p className="faint xs">
                {d.notes.slice(1).join(' ')} {d.missing.length ? `Нет данных: ${d.missing.join(', ')}.` : ''}
              </p>
            </div>
          );
        }}
      </States>
    </>
  );
}

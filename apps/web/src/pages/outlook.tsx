import { useMemo, useState } from 'react';
import { EU_AGGREGATE } from '@atlas/domain';
import { apiUrl } from '../api/client.ts';
import { useCompetitors, useMeta, useOutlook, useRegions } from '../api/hooks.ts';
import type { CompetitorsCount, GeoSeries, Outlook, Point } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, Section, SelectField, States } from '../components/ui.tsx';
import { GLOSSARY } from '../lib/glossary.ts';
import { fmtValue, Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { linesOption, PageHead } from './common.tsx';

const EA = 'EA20';
const SECTORS: Record<string, string> = { IND: 'Промышленность', SERV: 'Услуги', RET: 'Розница', CONS: 'Строительство' };
const STATUS: Record<CompetitorsCount['status'], string> = {
  ok: '',
  cached: '',
  unmapped: 'OpenStreetMap не покрывает эту отрасль.',
  disabled: 'Подсчёт по OpenStreetMap выключен владельцем.',
  no_area: 'В OpenStreetMap нет границы этого региона с кодом NUTS — посчитать нельзя.',
  quota_exhausted: 'Дневной лимит запросов к OpenStreetMap исчерпан — попробуйте завтра.',
  temporarily_unavailable: 'Сервер OpenStreetMap перегружен или не ответил — попробуйте через несколько минут.',
  unavailable: 'Хранилище результатов ещё не создано — обновите данные (миграция базы).',
};

type FcRow = Outlook['forecasts'][number];
const fcCols = ['gdp0', 'gdp1', 'gdp1o', 'infl1', 'unemp1'] as const;

function fcVal(r: FcRow, key: string, years: string[]): number | null {
  const [, y1, y2] = years as [string, string, string];
  switch (key) {
    case 'gdp0': return r.imf.gdp_growth[y1] ?? null;
    case 'gdp1': return r.imf.gdp_growth[y2] ?? null;
    case 'gdp1o': return r.oecd.gdp_growth[y2] ?? null;
    case 'infl1': return r.imf.inflation[y2] ?? null;
    case 'unemp1': return r.imf.unemployment[y2] ?? null;
    default: return null;
  }
}

export function OutlookPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = useOutlook(scope.geo);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'gdp1', dir: 'desc' });
  const name = (g: string) => (g === EA ? 'Еврозона' : countryName(meta, g));

  return (
    <>
      <PageHead title={`Прогнозы и деловой климат: ${countryName(meta, scope.geo)}`}>
        Куда движется экономика страны, сколько стоят деньги, как настроены бизнес и покупатели, где люди богаче и сколько конкурентов рядом. Эти данные дают фон и не меняют тип рынка, риск и баллы.
      </PageHead>
      <States q={q} empty={(d) => !d.forecasts.some((f) => Object.values(f.imf.gdp_growth).some((v) => v !== null))}>
        {(d) => {
          const [, y1, y2] = d.years as [string, string, string];
          const rows = [...d.forecasts].sort((a, b) => {
            if (sort.key === 'geo') return (sort.dir === 'asc' ? 1 : -1) * name(a.geo).localeCompare(name(b.geo));
            const va = fcVal(a, sort.key, d.years);
            const vb = fcVal(b, sort.key, d.years);
            if (va === null) return 1;
            if (vb === null) return -1;
            return sort.dir === 'asc' ? va - vb : vb - va;
          });
          const ea = d.forecasts.find((f) => f.geo === EA);
          const columns: Column<FcRow>[] = [
            { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: r.geo === scope.geo || r.geo === EA ? 600 : 400 }}>{name(r.geo)}</span> },
            { key: 'gdp0', header: th(`ВВП ${y1}`, '%, МВФ'), hint: GLOSSARY.fcGdp, align: 'r', sortable: true, cell: (r) => <Num v={fcVal(r, 'gdp0', d.years)} unit="percent" metric="fcGdp" bench={ea ? fcVal(ea, 'gdp0', d.years) : null} refLabel="еврозоны" /> },
            { key: 'gdp1', header: th(`ВВП ${y2}`, '%, МВФ'), hint: GLOSSARY.fcGdp, align: 'r', sortable: true, cell: (r) => <Num v={fcVal(r, 'gdp1', d.years)} unit="percent" metric="fcGdp" bench={ea ? fcVal(ea, 'gdp1', d.years) : null} refLabel="еврозоны" /> },
            { key: 'gdp1o', header: th(`ВВП ${y2}`, '%, OECD'), hint: GLOSSARY.fcGdp, align: 'r', sortable: true, cell: (r) => <Num v={fcVal(r, 'gdp1o', d.years)} unit="percent" /> },
            { key: 'infl1', header: th(`Инфляция ${y2}`, '%, МВФ'), hint: GLOSSARY.fcInflation, align: 'r', sortable: true, cell: (r) => <Num v={fcVal(r, 'infl1', d.years)} unit="percent" /> },
            { key: 'unemp1', header: th(`Безработица ${y2}`, '%, МВФ'), hint: GLOSSARY.fcUnemployment, align: 'r', sortable: true, cell: (r) => <Num v={fcVal(r, 'unemp1', d.years)} unit="percent" /> },
          ];
          const rename = (s: GeoSeries[], unit: string, base100 = false) => {
            const o = linesOption(s, scope, meta, unit, { base100 });
            return { ...o, series: (o.series as { name: string }[]).map((x) => (x.name === EA ? { ...x, name: 'Еврозона' } : x)) };
          };
          const gs = (geo: string, points: Point[], dataset: string): GeoSeries => ({ geo, adjustment: null, dataset, points });
          const loanGeo = scope.geo === EU_AGGREGATE ? EA : scope.geo;
          const lastLoan = d.credit.geo.filter((p) => p.value !== null).at(-1);
          const lastEsi = d.sentiment.esi.filter((p) => p.value !== null).at(-1);
          const lastCons = d.sentiment.consumer.filter((p) => p.value !== null).at(-1);
          return (
            <div className="grid">
              <Section
                title="Прогноз экономики"
                sub={`МВФ (World Economic Outlook) и OECD (Economic Outlook); ${y1} — оценка, ${y2} — прогноз`}
                foot="Цвет у роста ВВП (МВФ) — сравнение с еврозоной, отличие больше чем на 0,5 п. п. Прогнозы пересматривают дважды в год; у МВФ и OECD они могут расходиться — смотрите обе колонки."
              >
                <DataTable
                  caption="Прогноз экономики по странам"
                  columns={columns}
                  rows={rows}
                  rowKey={(r) => r.geo}
                  sort={sort.key}
                  dir={sort.dir}
                  onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
                  maxHeight={520}
                />
              </Section>
              <div className="grid cols-2">
                <Section
                  title="Стоимость кредита для малого бизнеса"
                  sub={lastLoan ? `Новые кредиты до 250 тыс. €, % годовых; последнее значение ${fmtValue(lastLoan.value, 'percent')} (${lastLoan.period})` : 'ЕЦБ, новые кредиты до 250 тыс. €'}
                  foot="ЕЦБ публикует ставки только для стран еврозоны. Для остальных ориентир дадут местный центробанк или банки."
                >
                  {d.credit.geo.length || d.credit.ref.length ? (
                    <Chart height={280} ariaLabel="Ставка по кредитам малому бизнесу" option={rename([gs(loanGeo, d.credit.geo, 'MIR'), ...(loanGeo === EA ? [] : [gs(EA, d.credit.ref, 'MIR')])], 'percent')} />
                  ) : (
                    <p className="muted">Нет данных.</p>
                  )}
                  {!d.credit.geo.length && loanGeo !== EA && <p className="muted small">{countryName(meta, scope.geo)} не входит в еврозону — показана только ставка еврозоны.</p>}
                </Section>
                <Section
                  title="Настроение рынка"
                  sub={lastEsi ? `Индекс экономических настроений ${fmtValue(lastEsi.value, 'index')} (${lastEsi.period})${lastCons ? `; уверенность потребителей ${fmtValue(lastCons.value, 'index')}` : ''}` : 'Опросы Еврокомиссии, ежемесячно'}
                  foot="100 — средний уровень за много лет: выше — бизнес и покупатели настроены лучше обычного. Это самый свежий сигнал о спросе."
                >
                  {d.sentiment.esi.length ? (
                    <Chart height={280} ariaLabel="Индекс экономических настроений" option={rename([gs(scope.geo, d.sentiment.esi, 'ei_bssi_m_r2'), ...(d.sentiment.esiRef.length ? [gs(EU_AGGREGATE, d.sentiment.esiRef, 'ei_bssi_m_r2')] : [])], 'index', true)} />
                  ) : (
                    <p className="muted">Опрос для этой страны не проводится.</p>
                  )}
                </Section>
              </div>
              <div className="grid cols-2">
                <Section title="Уверенность по отраслям" sub={`Баланс ответов, п. п.${d.sentiment.sectors[0]?.period ? `; ${d.sentiment.sectors[0].period}` : ''}`} foot={GLOSSARY.confidence}>
                  <table className="dt">
                    <thead>
                      <tr><th>Отрасль</th><th className="r">{countryName(meta, scope.geo)}</th>{scope.geo !== EU_AGGREGATE && <th className="r">ЕС-27</th>}</tr>
                    </thead>
                    <tbody>
                      {d.sentiment.sectors.map((s) => (
                        <tr key={s.code}>
                          <td>{SECTORS[s.code]}</td>
                          <td className="r"><Num v={s.value} unit="index" /></td>
                          {scope.geo !== EU_AGGREGATE && <td className="r"><Num v={s.ref} unit="index" /></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Section>
                <Section title="Доходы по регионам" sub={d.income.rows.length ? `Располагаемый доход на жителя, PPS; NUTS 2, ${d.income.rows[0]!.period}` : 'NUTS 2'} foot={GLOSSARY.income}>
                  {d.income.rows.length ? (
                    <div style={{ maxHeight: 300, overflow: 'auto' }}>
                      <table className="dt">
                        <tbody>
                          {d.income.rows.map((r) => (
                            <tr key={r.nuts}>
                              <td><span className="faint xs">{r.nuts}</span> {r.name}</td>
                              <td className="r"><Num v={r.value} unit="number" metric="income" bench={d.income.median} refLabel="медианы регионов" /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="muted">{scope.geo === EU_AGGREGATE ? 'Выберите страну.' : 'Eurostat не публикует доходы по регионам этой страны.'}</p>
                  )}
                </Section>
              </div>
              <Competitors enabled={d.osm.enabled} />
              <p className="muted small">
                Источники: {d.sources.map((s) => `${s.source.toUpperCase()} ${s.dataset} (загружено ${s.fetchedAt.slice(0, 10)})`).join('; ')}.
              </p>
            </div>
          );
        }}
      </States>
    </>
  );
}

function Competitors({ enabled }: { enabled: boolean }) {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const country = scope.geo === EU_AGGREGATE ? null : scope.geo;
  const list = useCompetitors(scope.geo, scope.nace);
  const regions = useRegions({ country: country ?? 'ES', nace: scope.nace, period: scope.period, metric: 'population' });
  const [nuts, setNuts] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<CompetitorsCount | null>(null);
  const options = useMemo(() => (regions.data?.rows ?? []).map((r) => ({ value: r.nuts, label: `${r.name} (${r.nuts})` })).sort((a, b) => a.label.localeCompare(b.label)), [regions.data]);

  const count = async () => {
    if (!nuts) return;
    setBusy(true);
    setRes(null);
    try {
      const r = await fetch(apiUrl('/outlook/competitors', { nuts, nace: scope.nace }), { method: 'POST', headers: { accept: 'application/json' } });
      setRes(r.ok ? ((await r.json()) as CompetitorsCount) : { nuts, name: nuts, nace: scope.nace, status: 'temporarily_unavailable' });
      void list.refetch();
    } finally {
      setBusy(false);
    }
  };

  const mapped = list.data?.mapped ?? true;
  return (
    <Section
      title="Конкуренты рядом"
      sub={`OpenStreetMap: ${naceName(meta, scope.nace)}${list.data?.tags.length ? ` — ${list.data.tags.join('; ')}` : ''}`}
      foot="Считаются точки, отмеченные волонтёрами OpenStreetMap, — это нижняя оценка. Результат хранится 7 дней; общий дневной лимит запросов ограничен."
    >
      {!country ? (
        <p className="muted">Выберите страну.</p>
      ) : !mapped ? (
        <p className="muted">OpenStreetMap не покрывает эту отрасль: точки такого бизнеса там не отмечаются.</p>
      ) : !enabled ? (
        <p className="muted">Подсчёт по OpenStreetMap выключен владельцем.</p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ minWidth: 320 }}>
              <SelectField id="osm-nuts" label="Регион (NUTS 3)" value={nuts} onChange={setNuts} options={[{ value: '', label: options.length ? 'Выберите регион' : 'Загрузка…' }, ...options]} />
            </div>
            <button className="btn" onClick={count} disabled={!nuts || busy}>{busy ? 'Считаем… до минуты' : 'Посчитать конкурентов'}</button>
          </div>
          {res && (res.status === 'ok' || res.status === 'cached') ? (
            <p style={{ marginTop: 12 }}>
              <b>{res.name}</b>: {res.tags!.map((t) => `${t.label.toLowerCase()} — ${fmtValue(t.count, 'number')}`).join(', ')}.{' '}
              {res.per1000 != null ? <>Это <b>{fmtValue(res.per1000, 'per_1000')}</b> на 1000 жителей.</> : 'Численность населения региона не опубликована.'}
            </p>
          ) : res ? (
            <p className="muted" style={{ marginTop: 12 }}>{STATUS[res.status]}</p>
          ) : null}
        </>
      )}
      {!!list.data?.counted.length && (
        <table className="dt" style={{ marginTop: 12 }}>
          <thead>
            <tr><th>Уже посчитано</th><th className="r">{th('Точек', 'OSM')}</th><th className="r" title={GLOSSARY.osmPer1000}>{th('На 1000 жителей', '')}</th><th className="r">Дата</th></tr>
          </thead>
          <tbody>
            {list.data.counted.map((c) => (
              <tr key={c.nuts}>
                <td><span className="faint xs">{c.nuts}</span> {c.name}</td>
                <td className="r"><Num v={c.total} unit="number" /></td>
                <td className="r"><Num v={c.per1000} unit="per_1000" /></td>
                <td className="r faint">{c.fetchedAt.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

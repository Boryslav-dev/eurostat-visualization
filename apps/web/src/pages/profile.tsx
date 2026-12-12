import { EU_AGGREGATE } from '@atlas/domain';
import { useConclusions, useCosts, useCostStructure, useCountryStart, useMarketSize, useMeta, usePulse, useRisk, useSummary, useTourism } from '../api/hooks.ts';
import { RISK_UNIT, RiskBadge, riskFactorRows } from './costRisk.tsx';
import { LegalCard, StartEnvTable } from './startBusiness.tsx';
import type { MV } from '../api/types.ts';
import { countryName, naceName, periodLabel } from '../components/ui.tsx';
import { Num, UNIT_LABEL, Value } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';

const KEYS = ['active', 'births', 'netRate', 'birthRate', 'deathRate', 's3', 'density', 'turnover', 'margin', 'avgTurn', 'realGrowth'];
const growth = (v: number | null | undefined) => (v == null ? null : v - 100);

function Block({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="pf-block">
      <h2>{title}</h2>
      {sub && <p className="pf-sub">{sub}</p>}
      {children}
    </section>
  );
}

function Pair({ label, children, eu }: { label: string; children: React.ReactNode; eu?: React.ReactNode }) {
  return (
    <tr>
      <td>{label}</td>
      <td className="r">{children}</td>
      <td className="r faint">{eu ?? ''}</td>
    </tr>
  );
}

export function ProfilePage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const summary = useSummary(scope);
  const pulse = usePulse(scope);
  const costs = useCosts(scope);
  const size = useMarketSize(scope);
  const tour = useTourism(scope);
  const risk = useRisk(scope);
  const struct = useCostStructure(scope);
  const start = useCountryStart(scope);
  const concl = useConclusions(scope);
  const loading = [summary, pulse, costs, size, tour, risk, struct, start, concl].some((q) => q.isLoading);

  const p = summary.data?.primary.metrics ?? {};
  const e = summary.data?.eu?.metrics ?? {};
  const pr = pulse.data?.table.find((t) => t.geo === scope.geo);
  const prEu = pulse.data?.table.find((t) => t.geo === EU_AGGREGATE);
  const cs = costs.data?.table.find((t) => t.geo === scope.geo);
  const csEu = costs.data?.table.find((t) => t.geo === EU_AGGREGATE);
  const ms = size.data?.rows.find((r) => r.geo === scope.geo);
  const msEu = size.data?.rows.find((r) => r.geo === EU_AGGREGATE);
  const tr = tour.data?.table.find((t) => t.geo === scope.geo);
  const trEu = tour.data?.table.find((t) => t.geo === EU_AGGREGATE);
  const rk = risk.data?.rows.find((r) => r.geo === scope.geo);
  const st = struct.data?.rows.find((r) => r.geo === scope.geo);
  const stEu = struct.data?.rows.find((r) => r.geo === EU_AGGREGATE);
  const others = [scope.geo, ...scope.compare];
  const otherRows = [summary.data?.primary, ...(summary.data?.compare ?? [])].filter((r): r is NonNullable<typeof r> => !!r && others.includes(r.geo));
  const label = (k: string) => meta?.metrics.find((m) => m.key === k);

  return (
    <div className="profile">
      <div className="pf-actions no-print">
        <button className="btn primary" onClick={() => window.print()} disabled={loading}>
          {loading ? 'Загружаем данные…' : 'Сохранить в PDF / печать'}
        </button>
        <span className="small muted">В окне печати выберите «Сохранить как PDF». Страна, отрасль и период берутся из контекста слева.</span>
      </div>

      <header className="pf-head">
        <div>
          <h1>{naceName(meta, scope.nace)}</h1>
          <p>
            {countryName(meta, scope.geo)} · {periodLabel(scope.period)} · сравнение с ЕС-27
          </p>
        </div>
        <div className="pf-meta">
          <b>Business Atlas Europe</b>
          <span>Данные от {meta ? new Date(meta.snapshotCreatedAt).toLocaleDateString('ru-RU') : '—'}</span>
          <span>NACE {scope.nace}</span>
        </div>
      </header>

      {concl.data && (
        <section className="pf-block pf-verdict">
          <h2>Вывод: {concl.data.marketType.label.toLowerCase()}</h2>
          <p className="pf-sub">{concl.data.marketType.summary}</p>
          <div className="pf-pm">
            <div>
              <b className="tone-pos">Плюсы</b>
              <ul>{concl.data.pluses.map((x) => <li key={x.key}>{x.text}</li>)}</ul>
            </div>
            <div>
              <b className="tone-neg">Минусы</b>
              <ul>{concl.data.minuses.map((x) => <li key={x.key}>{x.text}</li>)}</ul>
            </div>
          </div>
        </section>
      )}

      <div className="pf-grid">
        <Block title="Рынок и бизнес" sub={`Значение страны · ЕС-27`}>
          <table className="pf-table">
            <tbody>
              {KEYS.map((k) => {
                const m = label(k);
                return (
                  <Pair key={k} label={`${m?.short ?? k}${m && UNIT_LABEL[m.unit] && m.unit !== 'percent' ? `, ${UNIT_LABEL[m.unit]}` : ''}`} eu={<Value mv={e[k] as MV | undefined} />}>
                    <Value mv={p[k] as MV | undefined} metric={k} bench={(e[k] as MV | undefined)?.value} />
                  </Pair>
                );
              })}
            </tbody>
          </table>
        </Block>

        <div className="pf-col">
          <Block title="Пульс рынка" sub={pulse.data ? `${pulse.data.group.label}; ${pr?.period ?? '—'}, к тому же кварталу год назад` : undefined}>
            <table className="pf-table">
              <tbody>
                <Pair label="Регистрации компаний, %" eu={<Num v={prEu?.regYoY} unit="percent" />}><Num v={pr?.regYoY} unit="percent" metric="regYoY" /></Pair>
                <Pair label="Банкротства, %" eu={<Num v={prEu?.bkrYoY} unit="percent" />}><Num v={pr?.bkrYoY} unit="percent" metric="bkrYoY" /></Pair>
              </tbody>
            </table>
          </Block>
          <Block title="Цены и издержки" sub={costs.data ? `Рост с 2021 по ${cs?.year ?? '—'}; ${costs.data.priceIndex.label}` : undefined}>
            <table className="pf-table">
              <tbody>
                <Pair label="Цены отрасли, %" eu={<Num v={growth(csEu?.price)} unit="percent" />}><Num v={growth(cs?.price)} unit="percent" /></Pair>
                <Pair label="Стоимость труда, %" eu={<Num v={growth(csEu?.labour)} unit="percent" />}><Num v={growth(cs?.labour)} unit="percent" /></Pair>
                <Pair label="Электроэнергия, %" eu={<Num v={growth(csEu?.electricity)} unit="percent" />}><Num v={growth(cs?.electricity)} unit="percent" /></Pair>
                <Pair label="Давление на маржу" eu={<Num v={csEu?.pressure} unit="pp" />}><Num v={cs?.pressure} unit="pp" metric="pressure" /></Pair>
              </tbody>
            </table>
          </Block>
          <Block title="Покупательная способность" sub={ms?.pppYear ? `Уровень цен ${ms.pppYear}` : undefined}>
            <table className="pf-table">
              <tbody>
                <Pair label="Оборот отрасли на жителя, €" eu={<Num v={msEu?.turnPc} unit="eur" />}><Num v={ms?.turnPc} unit="eur" /></Pair>
                <Pair label="То же в ППС, €" eu={<Num v={msEu?.turnPcPps} unit="eur" />}><Num v={ms?.turnPcPps} unit="eur" /></Pair>
                <Pair label="Уровень цен, ЕС = 100" eu="100"><Num v={ms?.pli} unit="index" /></Pair>
                <Pair label="Потребление на жителя, ЕС = 100" eu="100"><Num v={ms?.aicPcPps} unit="index" metric="aicPcPps" bench={100} /></Pair>
              </tbody>
            </table>
          </Block>
          <Block title="Туризм" sub={tr ? `${tr.year}, все места размещения` : undefined}>
            <table className="pf-table">
              <tbody>
                <Pair label="Ночёвок на жителя" eu={<Num v={trEu?.perCapita} unit="index" />}><Num v={tr?.perCapita} unit="index" /></Pair>
                <Pair label="Доля иностранцев, %" eu={<Num v={trEu?.foreignShare} unit="percent" />}><Num v={tr?.foreignShare} unit="percent" /></Pair>
                <Pair label="К прошлому году, %" eu={<Num v={trEu?.yoy} unit="percent" />}><Num v={tr?.yoy} unit="percent" metric="tourYoY" /></Pair>
              </tbody>
            </table>
          </Block>
        </div>
      </div>

      <div className="pf-grid">
        <Block title="Риск и структура затрат" sub={rk ? `Рейтинг риска среди стран каталога, ${periodLabel(scope.period)}` : undefined}>
          <table className="pf-table">
            <tbody>
              <Pair label="Рейтинг риска, 0–100"><RiskBadge row={rk} /></Pair>
              {risk.data &&
                riskFactorRows(risk.data, scope.geo).map((f) => (
                  <Pair key={f.key} label={`${f.label}${f.percentile !== null ? ` · перц. ${Math.round(f.percentile)}` : ''}`}>
                    <Num v={f.value} unit={RISK_UNIT[f.key] ?? 'percent'} />
                  </Pair>
                ))}
              <Pair label="Закупки, % оборота (оценка)" eu={<Num v={stEu?.purchasesShare} unit="percent" />}><Num v={st?.purchasesShare} unit="percent" /></Pair>
              <Pair label="Персонал, % оборота" eu={<Num v={stEu?.staffShare} unit="percent" />}><Num v={st?.staffShare} unit="percent" /></Pair>
              <Pair label="Валовая прибыль, % оборота" eu={<Num v={stEu?.gosShare} unit="percent" />}><Num v={st?.gosShare} unit="percent" /></Pair>
              <Pair label="Затраты на наёмного, €/год" eu={<Num v={stEu?.costPerEmployee} unit="eur" />}><Num v={st?.costPerEmployee} unit="eur" /></Pair>
            </tbody>
          </table>
        </Block>
        <div className="pf-col">
          <Block title="Открытие бизнеса">
            {scope.geo !== EU_AGGREGATE && <LegalCard geo={scope.geo} />}
          </Block>
          <Block title="Стартовая среда" sub="Вся рыночная экономика">
            {start.data && <StartEnvTable c={start.data.country} eu={start.data.eu} period={start.data.period} geo={start.data.geo} />}
          </Block>
        </div>
      </div>

      {otherRows.length > 1 && (
        <Block title="Страны сравнения">
          <table className="pf-table pf-wide">
            <thead>
              <tr>
                <th>Страна</th>
                {['netRate', 'margin', 'density', 'realGrowth'].map((k) => (
                  <th key={k} className="r">{label(k)?.short ?? k}</th>
                ))}
                <th className="r">Оборот/жит. в ППС</th>
              </tr>
            </thead>
            <tbody>
              {otherRows.map((r) => (
                <tr key={r.geo}>
                  <td>{countryName(meta, r.geo)}</td>
                  {['netRate', 'margin', 'density', 'realGrowth'].map((k) => (
                    <td key={k} className="r"><Value mv={r.metrics[k]} metric={k} bench={(e[k] as MV | undefined)?.value} /></td>
                  ))}
                  <td className="r"><Num v={size.data?.rows.find((x) => x.geo === r.geo)?.turnPcPps} unit="eur" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Block>
      )}

      <footer className="pf-foot">
        Зелёный — лучше, красный — хуже; стрелка — выше или ниже нуля / ЕС-27 (динамика — относительно нуля, уровни — относительно ЕС-27; в пределах нормы без цвета). «н/д» — нет данных у источника, значения не подставляются. Источник: Eurostat (CC BY 4.0, © European Union): bd_size, sbs_ovw_act, sts_*, sts_rb_q, prc_hicp_aind, lc_lci_r2_a, nrg_pc_205, prc_ppp_ind, tour_occ_nim, earn_mw_cur. Статистика — средние по стране и отрасли, не прогноз для конкретного бизнеса.
        <br />
        {typeof window !== 'undefined' ? window.location.href : ''}
      </footer>
    </div>
  );
}

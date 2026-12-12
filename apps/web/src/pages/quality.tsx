import { fmtNum, fmtPct } from '@atlas/domain';
import { useMeta, useQuality } from '../api/hooks.ts';
import { periodLabel, ScreenFilters, Section, SelectField, States } from '../components/ui.tsx';
import { reasonText, safeHref, UNIT_LABEL } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { PageHead } from './common.tsx';

const SEV: Record<string, string> = { error: 'bad', warning: 'warn', info: 'info' };

export function QualityPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [f, setF] = useScreenParams('q', { reason: '', page: 0 });
  const q = useQuality({ reason: f.reason || undefined, page: f.page, period: scope.period });

  return (
    <>
      <PageHead title="Качество и источники">Что загружено, откуда и когда; какие значения исключены и почему; как считаются показатели.</PageHead>
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField
          id="q-reason"
          label="Причина"
          value={f.reason}
          onChange={(reason) => setF({ reason, page: 0 })}
          options={[{ value: '', label: 'Все' }, ...(q.data?.reasons ?? []).map((r) => ({ value: r.reason, label: `${reasonText(r.reason)} (${r.n})` }))].filter((o, i, a) => a.findIndex((x) => x.value === o.value) === i)}
        />
      </ScreenFilters>
      <States q={q} height={300}>
        {(d) => (
          <div className="grid">
            <div className="kpis">
              <div className="kpi"><div className="kpi-label">Снимок данных</div><div className="kpi-value" style={{ fontSize: 16 }}>{d.snapshotId}</div><div className="kpi-ref">опубликован {new Date(d.snapshotCreatedAt).toLocaleString('ru-RU')}</div></div>
              <div className="kpi"><div className="kpi-label">Строк рынка, {periodLabel(d.coverage.period)}</div><div className="kpi-value num">{fmtNum(d.coverage.rows)}</div><div className="kpi-ref">страна × отрасль</div></div>
              <div className="kpi"><div className="kpi-label">Замечаний качества</div><div className="kpi-value num">{fmtNum(d.reasons.reduce((a, r) => a + r.n, 0))}</div><div className="kpi-ref">{d.reasons.slice(0, 3).map((r) => `${reasonText(r.reason)}: ${r.n}`).join('; ')}</div></div>
              <div className="kpi"><div className="kpi-label">Наборов данных</div><div className="kpi-value num">{d.releases.length}</div><div className="kpi-ref">методика индекса {meta?.constants.INDEX_METHODOLOGY_VERSION}</div></div>
            </div>
            <div className="grid cols-2">
              <Section title={`Покрытие показателей, ${periodLabel(d.coverage.period)}`} sub="Доля строк страна × отрасль, где значение есть">
                <div className="table-wrap" style={{ maxHeight: 420 }}>
                  <table className="dt">
                    <tbody>
                      {d.coverage.metrics.map((m) => (
                        <tr key={m.key}>
                          <td>{m.label}</td>
                          <td style={{ width: '40%' }}><span className="scorebar"><span className="track"><i style={{ width: `${m.pct}%` }} /></span></span></td>
                          <td className="r num">{fmtPct(m.pct, 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
              <Section title="Источники и обновления">
                <div className="table-wrap" style={{ maxHeight: 420 }}>
                  <table className="dt">
                    <thead><tr><th>Набор</th><th className="r">Строк</th><th>Загружен</th></tr></thead>
                    <tbody>
                      {d.releases.map((r) => (
                        <tr key={r.source + r.dataset}>
                          <td>
                            <div className="small">{safeHref(r.methodologyUrl) ? <a href={safeHref(r.methodologyUrl)} target="_blank" rel="noreferrer noopener">{r.dataset}</a> : r.dataset}</div>
                            <div className="xs faint">{r.source}{r.label && r.label !== r.dataset ? ` · ${r.label}` : ''}</div>
                          </td>
                          <td className="r num">{fmtNum(r.rowCount)}</td>
                          <td className="small">{new Date(r.fetchedAt).toLocaleDateString('ru-RU')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            </div>
            <Section title="Журнал качества" sub={`${d.issues.total} записей: исключённые аномалии, карантин, разрывы рядов, замечания аудита снимка 3.0`}>
              <div className="table-wrap" style={{ maxHeight: 520 }}>
                <table className="dt">
                  <thead><tr><th>Уровень</th><th>Причина</th><th>Страна</th><th>Отрасль</th><th>Показатель</th><th>Период</th><th className="r">Значение</th><th>Комментарий</th></tr></thead>
                  <tbody>
                    {d.issues.rows.map((i) => (
                      <tr key={i.id}>
                        <td><span className={`badge ${SEV[i.severity] ?? ''}`}>{i.severity}</span></td>
                        <td className="small">{reasonText(i.reason)}</td>
                        <td>{i.geo ?? '—'}</td>
                        <td>{i.nace ?? '—'}</td>
                        <td className="small">{i.metric ?? '—'}</td>
                        <td>{i.period ?? '—'}</td>
                        <td className="r num small">{i.rawValue ?? '—'}</td>
                        <td className="small muted">{i.message}<div className="xs faint">{i.ruleVersion}{i.dataset ? ` · ${i.dataset}` : ''}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <button className="btn" disabled={f.page === 0} onClick={() => setF({ page: f.page - 1 })}>Назад</button>
                <span className="small muted">Стр. {f.page + 1} из {Math.max(1, Math.ceil(d.issues.total / d.issues.pageSize))}</span>
                <button className="btn" disabled={(f.page + 1) * d.issues.pageSize >= d.issues.total} onClick={() => setF({ page: f.page + 1 })}>Дальше</button>
              </div>
            </Section>
            <Section title="Показатели и формулы" sub="null — данных нет; в расчётах и фильтрах пропуск никогда не заменяется нулём">
              <dl className="dl">
                {(meta?.metrics ?? []).map((m) => (
                  <div key={m.key} style={{ display: 'contents' }}>
                    <dt>{m.label} <span className="unit">{UNIT_LABEL[m.unit]}</span></dt>
                    <dd className="small">{m.description} <span className="faint xs">({m.code})</span></dd>
                  </div>
                ))}
              </dl>
            </Section>
            <Section title="Запуски загрузки">
              <div className="table-wrap" style={{ maxHeight: 360 }}>
                <table className="dt">
                  <thead><tr><th>#</th><th>Тип</th><th>Источник</th><th>Статус</th><th>Начат</th><th>Итог</th></tr></thead>
                  <tbody>
                    {d.runs.map((r) => (
                      <tr key={r.id}>
                        <td className="num">{r.id}</td>
                        <td className="small">{r.kind}</td>
                        <td className="small">{r.source ?? '—'}</td>
                        <td><span className={`badge ${r.status === 'succeeded' ? 'ok' : r.status === 'failed' ? 'bad' : ''}`}>{r.status}</span></td>
                        <td className="small">{new Date(r.startedAt).toLocaleString('ru-RU')}</td>
                        <td className="xs muted">{r.error ?? Object.entries(r.counters).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === 'object' ? '…' : String(v)}`).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </div>
        )}
      </States>
    </>
  );
}

import { useState } from 'react';
import { api, ApiError } from '../api/client.ts';
import { useIntegrations, useMeta } from '../api/hooks.ts';
import type { Integration } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { countryName, CountrySelect, Field, Section, Seg, States } from '../components/ui.tsx';
import { usePersistentState } from '../state/persist.ts';
import { useScope } from '../state/scope.ts';
import { PageHead } from './common.tsx';
import { download } from './csv.ts';
import { safeHref } from '../lib/format.tsx';

type Kind = 'trends' | 'keyword_planner' | 'places_list';
interface Batch { id: string; kind: Kind; file: string; importedAt: string; rows: Record<string, unknown>[]; meta: Record<string, unknown>; warnings: string[] }
interface Competitor { name: string; address?: string; lat?: number | null; lon?: number | null; rating?: number | null; reviews?: number | null; url?: string; source: string }
interface RegistryCheck { status: 'user_verified' | 'unverified'; country: string; companyName: string | null; registrationNumber: string | null; url: string | null; checkedAt: string; note: string | null }
interface Research {
  id: string;
  name: string;
  segment: string;
  area: string;
  geo: string;
  language: string;
  terms: string;
  createdAt: string;
  batches: Batch[];
  competitors: Competitor[];
  domains: { domain: string; note: string; visits: string }[];
  registry: RegistryCheck[];
  notes: { at: string; text: string }[];
}

const uid = () => Math.random().toString(36).slice(2, 10);
const STATUS: Record<Integration['status'], [string, string]> = {
  ready: ['ok', 'готов'],
  manual: ['info', 'вручную'],
  disabled: ['', 'API выключен'],
  access_required: ['warn', 'нужен доступ'],
  quota_exhausted: ['bad', 'лимит исчерпан'],
  temporarily_unavailable: ['bad', 'недоступен'],
};
const KIND_LABEL: Record<Kind, string> = { trends: 'Google Trends', keyword_planner: 'Keyword Planner', places_list: 'Список мест' };

function ImportButton({ kind, onDone }: { kind: Kind; onDone: (b: Batch) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span>
      <label className="btn">
        {busy ? 'Разбираю…' : `Импорт CSV: ${KIND_LABEL[kind]}`}
        <input
          type="file"
          accept=".csv,.tsv,text/csv,text/plain"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setErr(null);
            if (file.size > 2 * 1024 * 1024) return setErr('Файл больше 2 МБ');
            setBusy(true);
            try {
              const buf = await file.arrayBuffer();
              let csv = new TextDecoder('utf-8').decode(buf);
              if (csv.charCodeAt(0) === 0xfffd || /\u0000/.test(csv)) csv = new TextDecoder('utf-16le').decode(buf);
              const r = await api.post<{ rows: Record<string, unknown>[]; meta: Record<string, unknown>; warnings: string[] }>('/research/imports/preview', { kind, csv });
              onDone({ id: uid(), kind, file: file.name, importedAt: new Date().toISOString(), rows: r.rows, meta: r.meta, warnings: r.warnings });
            } catch (x) {
              setErr(x instanceof ApiError ? x.message : 'Не удалось разобрать файл');
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {err && <div className="xs" style={{ color: 'var(--down)' }} role="alert">{err}</div>}
    </span>
  );
}

function Rows({ rows, max = 50 }: { rows: Record<string, unknown>[]; max?: number }) {
  const cols = Object.keys(rows[0] ?? {}).filter((c) => c !== 'raw');
  return (
    <div className="table-wrap" style={{ maxHeight: 300 }}>
      <table className="dt">
        <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i}>{cols.map((c) => <td key={c} className="small">{r[c] === null ? <span className="na">н/д</span> : Array.isArray(r[c]) ? (r[c] as unknown[]).join(', ') : String(r[c] ?? '')}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && <div className="xs faint" style={{ padding: 6 }}>Показано {max} из {rows.length}</div>}
    </div>
  );
}

export function LocalPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const integ = useIntegrations();
  const [items, setItems] = usePersistentState<Research[]>('research', []);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<'keywords' | 'competitors' | 'domains' | 'registry' | 'notes'>('keywords');
  const active = items.find((r) => r.id === (activeId ?? items[0]?.id)) ?? null;
  const update = (patch: Partial<Research>) => active && setItems(items.map((r) => (r.id === active.id ? { ...r, ...patch } : r)));
  const [form, setForm] = useState({ name: '', segment: '', area: '', terms: '', language: 'es' });
  const [reg, setReg] = useState({ companyName: '', registrationNumber: '', url: '', verified: false, note: '' });
  const [regErr, setRegErr] = useState<string | null>(null);

  const create = () => {
    if (!form.name.trim()) return;
    const r: Research = { id: uid(), name: form.name.trim(), segment: form.segment, area: form.area, geo: scope.geo, language: form.language, terms: form.terms, createdAt: new Date().toISOString(), batches: [], competitors: [], domains: [], registry: [], notes: [] };
    setItems([r, ...items]);
    setActiveId(r.id);
    setForm({ name: '', segment: '', area: '', terms: '', language: form.language });
  };
  const terms = active?.terms.split(',').map((t) => t.trim()).filter(Boolean) ?? [];
  const gmaps = (q: string) => `https://www.google.com/maps/search/${encodeURIComponent(q)}`;
  const trendsUrl = active ? `https://trends.google.com/trends/explore?geo=${active.geo === 'GB' ? 'GB' : active.geo}&q=${encodeURIComponent(terms.slice(0, 5).join(','))}` : '#';
  const places = integ.data?.providers.find((p) => p.provider === 'google_places');

  return (
    <>
      <PageHead
        title="Локальная проверка"
        actions={
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => download(`atlas-research-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), items }, null, 2), 'application/json')}>Экспорт JSON</button>
            <label className="btn">
              Импорт JSON
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    const data = JSON.parse(await f.text()) as { items?: Research[] };
                    if (!Array.isArray(data.items)) throw new Error();
                    const known = new Set(items.map((i) => i.id));
                    setItems([...items, ...data.items.filter((i) => i && typeof i.id === 'string' && !known.has(i.id))]);
                  } catch {
                    alert('Файл не похож на экспорт исследований атласа');
                  }
                }}
              />
            </label>
          </span>
        }
      >
        Проверка ниши на месте: спрос в поиске, конкуренты, сайты, регистрация компаний. Всё хранится только в этом браузере; на сервер отправляется лишь файл для разбора, и он не сохраняется.
      </PageHead>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 280px) minmax(0, 1fr)' }}>
        <div className="grid" style={{ alignContent: 'start' }}>
          <Section title="Исследования">
            <ul className="list-plain">
              {items.map((r) => (
                <li key={r.id}>
                  <button className="btn ghost" style={{ fontWeight: r.id === active?.id ? 600 : 400, whiteSpace: 'normal', textAlign: 'left' }} onClick={() => setActiveId(r.id)}>
                    {r.name} <span className="faint xs">{countryName(meta, r.geo)}{r.area ? `, ${r.area}` : ''}</span>
                  </button>
                </li>
              ))}
              {!items.length && <li className="small muted">Пока пусто. Создайте первое исследование ниже.</li>}
            </ul>
          </Section>
          <Section title="Новое исследование">
            <div className="grid" style={{ gap: 10 }}>
              <Field label="Название" id="r-name"><input id="r-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Кофейня у моря" /></Field>
              <Field label="Сегмент" id="r-seg"><input id="r-seg" className="input" value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })} placeholder="specialty coffee" /></Field>
              <Field label="Город или район" id="r-area"><input id="r-area" className="input" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="Валенсия, Ruzafa" /></Field>
              <Field label="Поисковые запросы через запятую" id="r-terms"><input id="r-terms" className="input" value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} placeholder="café de especialidad, brunch" /></Field>
              <Field label="Язык запросов" id="r-lang"><input id="r-lang" className="input" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value.slice(0, 5) })} /></Field>
              <div className="xs muted">Страна: {countryName(meta, scope.geo)} (из контекста)</div>
              <button className="btn primary" onClick={create} disabled={!form.name.trim()}>Создать</button>
            </div>
          </Section>
          <Section title="Источники">
            <States q={integ}>
              {(d) => (
                <ul className="list-plain grid" style={{ gap: 8 }}>
                  {d.providers.map((p) => (
                    <li key={p.provider} className="small">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                        <a href={p.docsUrl} target="_blank" rel="noreferrer noopener">{p.name}</a>
                        <span className={`badge ${STATUS[p.status][0]}`}>{STATUS[p.status][1]}</span>
                      </div>
                      <div className="xs faint">{p.note}</div>
                    </li>
                  ))}
                </ul>
              )}
            </States>
          </Section>
        </div>

        {active ? (
          <Section
            title={active.name}
            sub={`${countryName(meta, active.geo)}${active.area ? `, ${active.area}` : ''} · ${active.segment || 'сегмент не указан'} · создано ${new Date(active.createdAt).toLocaleDateString('ru-RU')}`}
            actions={<button className="btn ghost" style={{ color: 'var(--down)' }} onClick={() => confirm('Удалить исследование из браузера?') && (setItems(items.filter((r) => r.id !== active.id)), setActiveId(null))}>Удалить</button>}
          >
            <div style={{ marginBottom: 14 }}>
              <Seg label="Раздел исследования" value={tab} onChange={setTab} options={[{ value: 'keywords', label: 'Ключевые слова' }, { value: 'competitors', label: 'Конкуренты' }, { value: 'domains', label: 'Сайты' }, { value: 'registry', label: 'Реестры' }, { value: 'notes', label: 'Заметки' }]} />
            </div>

            {tab === 'keywords' && (
              <div className="grid" style={{ gap: 14 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a className="btn" href={trendsUrl} target="_blank" rel="noreferrer noopener">Открыть в Google Trends</a>
                  <ImportButton kind="trends" onDone={(b) => update({ batches: [b, ...active.batches] })} />
                  <ImportButton kind="keyword_planner" onDone={(b) => update({ batches: [b, ...active.batches] })} />
                </div>
                <p className="xs muted" style={{ margin: 0 }}>Шкала Google Trends 0–100 относительна внутри одного экспорта, поэтому разные выгрузки не объединяются. «&lt;1» хранится как пропуск, а не ноль.</p>
                {active.batches.filter((b) => b.kind !== 'places_list').map((b) => (
                  <div key={b.id} className="section" style={{ padding: 12 }}>
                    <div className="section-head">
                      <div>
                        <b className="small">{KIND_LABEL[b.kind]}: {b.file}</b>
                        <div className="xs faint">{new Date(b.importedAt).toLocaleString('ru-RU')} · {b.rows.length} строк{b.meta.geo ? ` · ${String(b.meta.geo)}` : ''}</div>
                      </div>
                      <button className="btn ghost" onClick={() => update({ batches: active.batches.filter((x) => x.id !== b.id) })}>Убрать</button>
                    </div>
                    {b.warnings.length > 0 && <div className="banner warn xs">{b.warnings.join('; ')}</div>}
                    {b.kind === 'trends' ? (
                      <Chart
                        height={220}
                        ariaLabel={`Google Trends: ${b.file}`}
                        option={(() => {
                          const ts = [...new Set(b.rows.map((r) => String(r.term)))];
                          const dates = [...new Set(b.rows.map((r) => String(r.date)))];
                          const colors = ['#2f5bea', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
                          return {
                            legend: { top: 0, textStyle: { fontSize: 11 } },
                            tooltip: { trigger: 'axis' },
                            xAxis: { type: 'category', data: dates },
                            yAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#eef1f5' } } },
                            series: ts.map((t, i) => ({ type: 'line', name: t, showSymbol: false, data: dates.map((d) => (b.rows.find((r) => r.term === t && r.date === d)?.value as number | null) ?? null), lineStyle: { width: 2, color: colors[i % 5] }, itemStyle: { color: colors[i % 5] } })),
                          };
                        })()}
                      />
                    ) : (
                      <Rows rows={b.rows} />
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === 'competitors' && (
              <div className="grid" style={{ gap: 14 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <a className="btn" href={gmaps(`${active.segment || terms[0] || active.name} ${active.area}`)} target="_blank" rel="noreferrer noopener">Искать в Google Maps</a>
                  <ImportButton
                    kind="places_list"
                    onDone={(b) => update({ competitors: [...active.competitors, ...b.rows.map((r) => ({ name: String(r.name ?? ''), address: r.address as string | undefined, lat: r.lat as number | null, lon: r.lon as number | null, rating: r.rating as number | null, reviews: r.reviews as number | null, url: r.url as string | undefined, source: `CSV ${b.file}` }))] })}
                  />
                  <button className="btn" onClick={() => { const name = prompt('Название конкурента')?.trim(); if (name) update({ competitors: [...active.competitors, { name, address: prompt('Адрес (необязательно)') ?? '', source: 'вручную' }] }); }}>Добавить вручную</button>
                  <button className="btn" disabled title={places?.note}>Найти через Places API</button>
                  {places && <span className={`badge ${STATUS[places.status][0]}`}>{STATUS[places.status][1]}</span>}
                </div>
                <p className="xs muted" style={{ margin: 0 }}>Список отражает только то, что вы нашли или импортировали ({active.area || 'район не указан'}); это не полная перепись рынка.</p>
                {active.competitors.some((c) => c.lat != null && c.lon != null) && (
                  <Chart
                    height={260}
                    ariaLabel="Конкуренты на плоскости координат"
                    option={{
                      tooltip: { trigger: 'item', formatter: (p: { data: { name: string } }) => p.data.name },
                      xAxis: { type: 'value', scale: true, name: 'долгота', splitLine: { lineStyle: { color: '#eef1f5' } } },
                      yAxis: { type: 'value', scale: true, name: 'широта', splitLine: { lineStyle: { color: '#eef1f5' } } },
                      series: [{ type: 'scatter', symbolSize: 10, itemStyle: { color: '#2f5bea', borderColor: '#fff', borderWidth: 2 }, data: active.competitors.filter((c) => c.lat != null && c.lon != null).map((c) => ({ name: c.name, value: [c.lon, c.lat] })) }],
                    }}
                  />
                )}
                <div className="small muted">Найдено: {active.competitors.length}</div>
                {active.competitors.length > 0 && <Rows rows={active.competitors as unknown as Record<string, unknown>[]} max={200} />}
                {active.competitors.length > 0 && <button className="btn ghost" onClick={() => confirm('Очистить список?') && update({ competitors: [] })}>Очистить список</button>}
              </div>
            )}

            {tab === 'domains' && (
              <div className="grid" style={{ gap: 10 }}>
                <p className="xs muted" style={{ margin: 0 }}>Оценку визитов указывайте только из своих источников (например, Similarweb по вашей лицензии). Атлас сам трафик не оценивает.</p>
                <button className="btn" style={{ justifySelf: 'start' }} onClick={() => { const d = prompt('Домен, например example.es')?.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0]; if (d) update({ domains: [...active.domains, { domain: d, note: '', visits: '' }] }); }}>Добавить сайт</button>
                {active.domains.map((d, i) => (
                  <div key={d.domain + i} style={{ display: 'grid', gridTemplateColumns: '1fr 160px 1fr auto auto', gap: 8, alignItems: 'center' }}>
                    <b className="small">{d.domain}</b>
                    <input className="input" placeholder="Визитов/мес. (ваш источник)" value={d.visits} onChange={(e) => update({ domains: active.domains.map((x, j) => (j === i ? { ...x, visits: e.target.value } : x)) })} />
                    <input className="input" placeholder="Заметка" value={d.note} onChange={(e) => update({ domains: active.domains.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })} />
                    <a className="btn" href={`https://www.similarweb.com/website/${encodeURIComponent(d.domain)}/`} target="_blank" rel="noreferrer noopener">Similarweb</a>
                    <button className="btn ghost" onClick={() => update({ domains: active.domains.filter((_, j) => j !== i) })}>×</button>
                  </div>
                ))}
              </div>
            )}

            {tab === 'registry' && (
              <div className="grid" style={{ gap: 12 }}>
                <p className="small muted" style={{ margin: 0 }}>
                  Найдите компанию на портале <a href="https://e-justice.europa.eu/topics/registers-business-insolvency-land/business-registers-search-company-eu_en" target="_blank" rel="noreferrer noopener">BRIS (e-Justice)</a> и запишите результат. Отметка «проверено» ставится вами; атлас данные реестра не подтверждает.
                </p>
                <div className="grid cols-2" style={{ gap: 10 }}>
                  <CountrySelect id="rg-country" meta={meta} value={active.geo} onChange={(geo) => update({ geo })} allowEu={false} />
                  <Field label="Название компании" id="rg-name"><input id="rg-name" className="input" value={reg.companyName} onChange={(e) => setReg({ ...reg, companyName: e.target.value })} /></Field>
                  <Field label="Регистрационный номер" id="rg-num"><input id="rg-num" className="input" value={reg.registrationNumber} onChange={(e) => setReg({ ...reg, registrationNumber: e.target.value })} /></Field>
                  <Field label="Ссылка на запись в реестре" id="rg-url"><input id="rg-url" className="input" value={reg.url} onChange={(e) => setReg({ ...reg, url: e.target.value })} placeholder="https://…" /></Field>
                </div>
                <label className="check"><input type="checkbox" checked={reg.verified} onChange={(e) => setReg({ ...reg, verified: e.target.checked })} />Я нашёл компанию в реестре</label>
                {regErr && <div className="xs" style={{ color: 'var(--down)' }} role="alert">{regErr}</div>}
                <button
                  className="btn primary"
                  style={{ justifySelf: 'start' }}
                  onClick={async () => {
                    setRegErr(null);
                    try {
                      const r = await api.post<RegistryCheck>('/research/registry-checks/validate', { country: active.geo, companyName: reg.companyName || undefined, registrationNumber: reg.registrationNumber || undefined, url: reg.url || undefined, verified: reg.verified, note: reg.note || undefined });
                      update({ registry: [r, ...active.registry] });
                      setReg({ companyName: '', registrationNumber: '', url: '', verified: false, note: '' });
                    } catch (x) {
                      setRegErr(x instanceof ApiError ? x.message : 'Не удалось сохранить проверку');
                    }
                  }}
                >
                  Записать проверку
                </button>
                {active.registry.map((r, i) => (
                  <div key={i} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`badge ${r.status === 'user_verified' ? 'ok' : 'warn'}`}>{r.status === 'user_verified' ? 'проверено пользователем' : 'не подтверждено'}</span>
                    <b>{r.companyName ?? '—'}</b>
                    <span className="muted">{r.country} {r.registrationNumber ?? ''}</span>
                    {safeHref(r.url) && <a href={safeHref(r.url)} target="_blank" rel="noreferrer noopener">запись</a>}
                    <span className="faint xs">{new Date(r.checkedAt).toLocaleDateString('ru-RU')}</span>
                  </div>
                ))}
              </div>
            )}

            {tab === 'notes' && (
              <div className="grid" style={{ gap: 10 }}>
                <textarea
                  className="input"
                  style={{ height: 90, padding: 10 }}
                  placeholder="Наблюдение, вывод, следующий шаг… (Ctrl+Enter — сохранить)"
                  onKeyDown={(e) => {
                    const t = e.currentTarget;
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && t.value.trim()) {
                      update({ notes: [{ at: new Date().toISOString(), text: t.value.trim() }, ...active.notes] });
                      t.value = '';
                    }
                  }}
                />
                {active.notes.map((n, i) => (
                  <div key={i} className="small"><span className="faint xs">{new Date(n.at).toLocaleString('ru-RU')}</span><div style={{ whiteSpace: 'pre-wrap' }}>{n.text}</div></div>
                ))}
              </div>
            )}
          </Section>
        ) : (
          <div className="state">Создайте исследование, чтобы собрать данные о нише на месте.</div>
        )}
      </div>
    </>
  );
}

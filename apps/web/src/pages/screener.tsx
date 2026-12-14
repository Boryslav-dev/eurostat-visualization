import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { useNavigate } from 'react-router';
import { DEFAULT_MIN_INDEX_COVERAGE_PCT, EU_AGGREGATE, SCORE_COMPONENTS } from '@atlas/domain';
import { useMeta, useOpportunities, useRiskSectors } from '../api/hooks.ts';
import type { OpportunityRow } from '../api/types.ts';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { Check, countryName, naceName, NumberField, periodLabel, ScreenFilters, Section, SelectField, Slider, States } from '../components/ui.tsx';
import { fmtNum, fmtPct } from '@atlas/domain';
import { colHeader, th, UNIT_LABEL, Value } from '../lib/format.tsx';
import { usePersistentState } from '../state/persist.ts';
import { scopeToParams, useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { PageHead } from './common.tsx';
import { RiskBadge } from './costRisk.tsx';

type Weights = Record<string, number>;
const BALANCED: Weights = Object.fromEntries(SCORE_COMPONENTS.map((s) => [s.key, s.weight]));
const LABEL: Record<string, string> = { realGrowth: 'Реальный рост', margin: 'Маржа', s3: 'Выживаемость 3 года', density: 'Плотность', turnPc: 'Оборот на жителя', netRate: 'Чистый баланс', businessBarrier: 'Барьер регулирования' };
const LOWER_BETTER = new Set(['density', 'businessBarrier']);
const labelOf = (k: string) => (LABEL[k] ?? k) + (LOWER_BETTER.has(k) ? ' (ниже — лучше)' : '');
const W_PARAMS = Object.fromEntries(SCORE_COMPONENTS.map((s) => [`w_${s.key}`, s.weight]));

export function ScreenerPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const navigate = useNavigate();
  const [f, setF, reset] = useScreenParams('scr', {
    minMargin: null as number | null,
    minS3: null as number | null,
    minRealGrowth: null as number | null,
    maxDensity: null as number | null,
    minTurnPc: null as number | null,
    positiveNet: false as boolean,
    densityBelowEu: false as boolean,
    coverage: DEFAULT_MIN_INDEX_COVERAGE_PCT,
    strict: true as boolean,
    sort: 'score' as string,
    dir: 'desc' as 'asc' | 'desc',
    page: 0,
    size: 50,
    all: false as boolean,
    only: false as boolean,
    ...W_PARAMS,
  });
  const [presets, setPresets] = usePersistentState<{ name: string; version: number; weights: Weights }[]>('screener.presets', []);
  const [open, setOpen] = useState<OpportunityRow | null>(null);
  const weights: Weights = Object.fromEntries(SCORE_COMPONENTS.map((s) => [s.key, Number((f as Record<string, unknown>)[`w_${s.key}`] ?? s.weight)]));
  const wSum = Object.values(weights).reduce((a, b) => a + b, 0);
  const geo = scope.geo === EU_AGGREGATE ? 'ES' : scope.geo;
  const pageSize = [50, 100, 200, 500].includes(Number(f.size)) ? Number(f.size) : 50;
  const all = !!f.all;
  const only = !!f.only;
  const keyOf = (r: OpportunityRow) => `${r.geo}|${r.nace}`;

  const q = useOpportunities({
    geo,
    allGeos: all || undefined,
    nace: only ? scope.nace : undefined,
    period: scope.period,
    weights,
    minCoveragePct: f.coverage,
    // One industry is at most one row per country: keep rows without an index visible.
    strict: f.strict && !only,
    filters: {
      minMargin: f.minMargin ?? undefined,
      minS3: f.minS3 ?? undefined,
      minRealGrowth: f.minRealGrowth ?? undefined,
      maxDensity: f.maxDensity ?? undefined,
      minTurnPc: f.minTurnPc ?? undefined,
      positiveNet: f.positiveNet || undefined,
      densityBelowEu: f.densityBelowEu || undefined,
    },
    sort: f.sort,
    dir: f.dir,
    page: f.page,
    pageSize,
  });
  const risk = useRiskSectors(geo, scope.period, !all);
  const riskBy = useMemo(() => new Map((risk.data?.rows ?? []).map((x) => [x.nace, { geo, factors: [], ...x }])), [risk.data, geo]);
  const set = (patch: Partial<typeof f>) => setF({ ...patch, page: 0 });
  const setWeights = (w: Weights) => set(Object.fromEntries(Object.entries(w).map(([k, v]) => [`w_${k}`, v])) as Partial<typeof f>);

  const columns: Column<OpportunityRow>[] = [
    { key: 'nace', header: 'Отрасль', sticky: true, sortable: true, cell: (r) => (<><span className="faint xs">{r.nace}</span> {r.nameRu}</>) },
    ...(all ? [{ key: 'geo', header: 'Страна', sortable: true, cell: (r: OpportunityRow) => <span style={{ fontWeight: r.geo === scope.geo ? 600 : 400 }}>{countryName(meta, r.geo)}</span> }] : []),
    {
      key: 'score',
      header: 'Индекс',
      hint: GLOSSARY.screenerIndex,
      sortable: true,
      cell: (r) =>
        r.score === null ? (
          <span className="na" title={`Покрытие ${fmtPct(r.coverage, 0)} ниже порога ${f.coverage}%`}>н/д</span>
        ) : (
          <span className="scorebar">
            <span className="num" style={{ width: 34 }}>{fmtNum(r.score, 0)}</span>
            <span className="track"><i style={{ width: `${r.score}%` }} /></span>
          </span>
        ),
    },
    { key: 'coverage', header: 'Покрытие', hint: GLOSSARY.screenerCoverage, align: 'r', sortable: true, cell: (r) => <span className="num">{fmtPct(r.coverage, 0)}</span> },
    {
      key: 'risk',
      header: th('Риск', '0–100'),
      hint: GLOSSARY.risk,
      align: 'r',
      sortable: true,
      cell: (r) => (all ? <RiskBadge row={r.risk ? { geo: r.geo, factors: [], ...r.risk } : undefined} /> : risk.isLoading ? <span className="faint">…</span> : <RiskBadge row={riskBy.get(r.nace)} />),
    },
    ...(['margin', 'realGrowth', 's3', 'density', 'netRate', 'turnPc'] as const).map<Column<OpportunityRow>>((k) => {
      const m = meta?.metrics.find((x) => x.key === k);
      return { key: k, header: m ? colHeader(m.short, m.unit) : k, hint: GLOSSARY[k] ?? m?.description, align: 'r', sortable: true, cell: (r) => <Value mv={r.metrics[k]} metric={k} /> };
    }),
  ];

  return (
    <>
      <PageHead title={`Поиск ниш: ${all ? 'все страны' : countryName(meta, geo)}${only ? ` · ${naceName(meta, scope.nace)}` : ''}`}>
        Индекс 0–100: взвешенные перцентили отрасли среди стран каталога (без ЕС-27), {periodLabel(scope.period)}. Если данных меньше порога покрытия, индекс не считается.
        {all && ' Режим «все страны»: каждая строка — отрасль в одной стране, индекс тот же, что и в режиме одной страны, поэтому строки можно сравнивать напрямую.'}
      </PageHead>
      {!all && scope.geo === EU_AGGREGATE && <div className="banner warn">Для агрегата ЕС-27 индекс не считается — показана Испания. Выберите страну в контексте.</div>}
      <ScreenFilters>
        <h2>Фильтры экрана</h2>
        <SelectField
          id="f-all"
          label="Страны"
          value={all ? 'all' : 'one'}
          onChange={(v) => set({ all: v === 'all', ...(v !== 'all' && f.sort === 'geo' ? { sort: 'score', dir: 'desc' as const } : {}) })}
          options={[{ value: 'one', label: `Только ${countryName(meta, geo)}` }, { value: 'all', label: 'Все страны каталога' }]}
        />
        <SelectField
          id="f-only"
          label="Отрасли"
          value={only ? 'one' : 'all'}
          onChange={(v) => set({ only: v === 'one' })}
          options={[{ value: 'all', label: 'Все отрасли' }, { value: 'one', label: `Только ${scope.nace} (из контекста)` }]}
        />
        <NumberField id="f-margin" label="Маржа от" suffix="%" value={f.minMargin} onChange={(v) => set({ minMargin: v })} />
        <NumberField id="f-s3" label="Выживаемость 3 года от" suffix="%" value={f.minS3} onChange={(v) => set({ minS3: v })} />
        <NumberField id="f-growth" label="Реальный рост от" suffix="%" value={f.minRealGrowth} onChange={(v) => set({ minRealGrowth: v })} />
        <NumberField id="f-density" label="Плотность до" suffix="на 1000 жит." value={f.maxDensity} onChange={(v) => set({ maxDensity: v })} />
        <NumberField id="f-turnpc" label="Оборот на жителя от" suffix="€" value={f.minTurnPc} onChange={(v) => set({ minTurnPc: v })} />
        <Check label="Открытий больше, чем закрытий" checked={f.positiveNet} onChange={(v) => set({ positiveNet: v })} />
        <Check label="Плотность ниже ЕС-27" checked={f.densityBelowEu} onChange={(v) => set({ densityBelowEu: v })} />
        <p className="xs faint" style={{ margin: 0 }}>Отрасль без значения не проходит заданный фильтр: пропуск не считается нулём.</p>
        <h2>Веса индекса</h2>
        <SelectField
          id="f-preset"
          label="Набор весов"
          value=""
          onChange={(v) => {
            if (v === 'balanced') setWeights(BALANCED);
            const p = presets.find((x) => `${x.name}@${x.version}` === v);
            if (p) setWeights(p.weights);
          }}
          options={[{ value: '', label: 'Выбрать…' }, { value: 'balanced', label: 'Сбалансированный v1' }, ...presets.map((p) => ({ value: `${p.name}@${p.version}`, label: `${p.name} v${p.version}` }))]}
        />
        {SCORE_COMPONENTS.map((s) => (
          <Slider key={s.key} label={labelOf(s.key)} value={weights[s.key]!} max={50} onChange={(v) => setWeights({ ...weights, [s.key]: v })} />
        ))}
        <div className="xs muted">Сумма весов: {wSum} (нормируется автоматически)</div>
        <button
          className="btn"
          onClick={() => {
            const name = window.prompt('Название набора весов')?.trim();
            if (!name) return;
            const version = Math.max(0, ...presets.filter((p) => p.name === name).map((p) => p.version)) + 1;
            setPresets([...presets, { name: name.slice(0, 40), version, weights }]);
          }}
        >
          Сохранить набор
        </button>
        <Slider label="Минимальное покрытие" value={f.coverage} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => set({ coverage: v })} />
        <Check label="Скрыть отрасли без индекса" checked={f.strict} onChange={(v) => set({ strict: v })} />
        <button className="btn ghost" onClick={reset}>Сбросить фильтры</button>
      </ScreenFilters>

      <Section
        title="Отрасли"
        sub={q.data ? `${q.data.total} ${all ? 'строк «страна × отрасль»' : 'отраслей'} · пул сравнения: ${q.data.peersPool.size} стран · методика ${q.data.methodologyVersion}` : undefined}
        foot="Нажмите на строку, чтобы увидеть вклад каждого показателя. Для детальных кодов (большинство групп и классов) Евростат не публикует демографию — открытия, закрытия, выживаемость и плотность, поэтому риск и индекс у них часто не считаются. Такие строки скрыты галочкой «Скрыть отрасли без индекса»; значения не подставляются."
      >
        <States q={q} empty={(d) => !d.rows.length}>
          {(d) => (
            <>
              <DataTable
                caption="Отрасли по индексу"
                columns={columns}
                rows={d.rows}
                rowKey={keyOf}
                sort={f.sort}
                dir={f.dir}
                onSort={(k) => set({ sort: k, dir: f.sort === k ? (f.dir === 'desc' ? 'asc' : 'desc') : k === 'nace' || k === 'risk' || k === 'geo' ? 'asc' : 'desc' })}
                onRowClick={setOpen}
                selected={open ? keyOf(open) : undefined}
                maxHeight={620}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <button className="btn" disabled={f.page === 0} onClick={() => setF({ page: f.page - 1 })}>Назад</button>
                <span className="small muted">Стр. {f.page + 1} из {Math.max(1, Math.ceil(d.total / pageSize))}</span>
                <button className="btn" disabled={(f.page + 1) * pageSize >= d.total} onClick={() => setF({ page: f.page + 1 })}>Дальше</button>
                <label className="small muted" style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                  Строк на странице
                  <select className="select" style={{ width: 'auto' }} value={pageSize} onChange={(e) => set({ size: Number(e.target.value) })}>
                    {[50, 100, 200, 500].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              </div>
            </>
          )}
        </States>
      </Section>

      {open && (
        <>
          <div className="overlay" onClick={() => setOpen(null)} />
          <div className="drawer" role="dialog" aria-label={`Разбор индекса: ${open.nameRu}`}>
            <div className="drawer-head">
              <div>
                <div className="faint xs">{open.nace}{all ? ` · ${countryName(meta, open.geo)}` : ''}</div>
                <h3>{open.nameRu}</h3>
                <div className="small muted">
                  Индекс {open.score === null ? 'не рассчитан' : fmtNum(open.score, 0)} · покрытие {fmtPct(open.coverage, 0)}
                </div>
              </div>
              <button className="btn ghost" onClick={() => setOpen(null)}>Закрыть</button>
            </div>
            <div className="drawer-body">
              <table className="dt">
                <thead>
                  <tr><th>Показатель</th><th className="r">Значение</th><th className="r">Перцентиль</th><th className="r">Вес</th><th className="r">Стран</th></tr>
                </thead>
                <tbody>
                  {open.breakdown.map((b) => {
                    const m = meta?.metrics.find((x) => x.key === b.key);
                    return (
                      <tr key={b.key}>
                        <td>{LABEL[b.key] ?? b.key}{LOWER_BETTER.has(b.key) && <div className="xs faint">ниже — лучше</div>}</td>
                        <td className="r"><Value mv={open.metrics[b.key] ?? (m ? { value: b.value, unit: m.unit, quality: 'published', flags: [], reason: b.reason as never, period: '', provenance: null } : undefined)} /></td>
                        <td className="r num">{b.percentile === null ? <span className="na" title={b.peers < 4 ? 'меньше 4 стран с данными' : 'нет значения'}>н/д</span> : fmtNum(b.percentile, 0)}</td>
                        <td className="r num">{b.weight}</td>
                        <td className="r num">{b.peers}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="xs muted" style={{ margin: 0 }}>Перцентиль считается среди стран каталога с данными по этой отрасли и периоду; для «ниже — лучше» шкала перевёрнута. Нужно минимум 4 страны.</p>
              <button className="btn primary" onClick={() => navigate({ pathname: '/overview', search: scopeToParams({ ...scope, geo: open.geo, nace: open.nace }, new URLSearchParams(window.location.search)).toString() })}>
                Открыть в обзоре
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}

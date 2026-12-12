import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { EU_AGGREGATE } from '@atlas/domain';
import { useCompare, useMarketSize, useMeta, useRisk } from '../api/hooks.ts';
import { Chart, geoColor } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, periodLabel, ScreenFilters, Section, Slider } from '../components/ui.tsx';
import { Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { useScreenParams } from '../state/useScreenParams.ts';
import { PageHead } from './common.tsx';
import { RiskBadge, sortRows } from './costRisk.tsx';

/** Ranking factors. dir +1: higher is better for an entrant. */
const FACTORS = [
  { key: 'size', w: 'wSize', label: 'Размер рынка', hint: 'оборот отрасли на жителя в ППС', unit: 'eur', dir: 1, def: 20, tip: GLOSSARY.finderSize },
  { key: 'power', w: 'wPower', label: 'Покупательная способность', hint: 'потребление на жителя, ЕС = 100', unit: 'index', dir: 1, def: 10, tip: GLOSSARY.finderPower },
  { key: 'growth', w: 'wGrowth', label: 'Реальный рост', hint: 'индекс объёма STS', unit: 'percent', dir: 1, def: 15, tip: GLOSSARY.realGrowth },
  { key: 'net', w: 'wNet', label: 'Чистый баланс', hint: 'открытия минус закрытия', unit: 'percent', dir: 1, def: 10, tip: GLOSSARY.netRate },
  { key: 'margin', w: 'wMargin', label: 'Маржа', hint: 'GOS / оборот', unit: 'percent', dir: 1, def: 15, tip: GLOSSARY.margin },
  { key: 'surv', w: 'wSurv', label: 'Выживаемость 3 года', hint: '', unit: 'percent', dir: 1, def: 10, tip: GLOSSARY.s3 },
  { key: 'comp', w: 'wComp', label: 'Низкая конкуренция', hint: 'меньше фирм на 1000 жителей — лучше', unit: 'per_1000', dir: -1, def: 10, tip: GLOSSARY.finderComp },
  { key: 'risk', w: 'wRisk', label: 'Низкий риск', hint: 'рейтинг риска — меньше лучше', unit: 'index', dir: -1, def: 10, tip: GLOSSARY.finderRisk },
] as const;
const DEFAULTS = Object.fromEntries(FACTORS.map((f) => [f.w, f.def])) as Record<(typeof FACTORS)[number]['w'], number>;
const MIN_COVERAGE = 60;
const MIN_PEERS = 4;

interface Row {
  geo: string;
  values: Record<string, number | null>;
  pct: Record<string, number | null>;
  score: number | null;
  coverage: number;
}

export function FinderPage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const [w, setW, reset] = useScreenParams('mf', DEFAULTS);
  const all = useCompare({ mode: 'country', geo: scope.geo, nace: scope.nace, period: scope.period, sort: 'active', dir: 'desc', limit: 100 });
  const size = useMarketSize(scope);
  const risk = useRisk(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'score', dir: 'desc' });
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);

  const rows = useMemo<Row[]>(() => {
    const geos = (all.data?.rows ?? []).map((r) => r.geo).filter((g) => g !== EU_AGGREGATE);
    const values = new Map<string, Record<string, number | null>>();
    for (const g of geos) {
      const m = all.data!.rows.find((r) => r.geo === g)!.metrics;
      const s = size.data?.rows.find((r) => r.geo === g);
      const rk = risk.data?.rows.find((r) => r.geo === g);
      values.set(g, {
        size: s?.turnPcPps ?? null,
        power: s?.aicPcPps ?? null,
        growth: m.realGrowth?.value ?? null,
        net: m.netRate?.value ?? null,
        margin: m.margin?.value ?? null,
        surv: m.s3?.value ?? null,
        comp: m.density?.value ?? null,
        risk: rk?.score ?? null,
      });
    }
    // Attractiveness percentile per factor: share of countries this one beats (ties count half).
    const pctOf = (key: string, dir: number, v: number) => {
      const peers = geos.map((g) => values.get(g)![key]).filter((x): x is number => x !== null);
      if (peers.length < MIN_PEERS) return null;
      const better = peers.filter((x) => dir * x < dir * v).length;
      const ties = peers.filter((x) => x === v).length;
      return (100 * (better + 0.5 * Math.max(0, ties - 1))) / (peers.length - 1);
    };
    const totalW = FACTORS.reduce((s, f) => s + w[f.w], 0);
    return geos.map((g) => {
      const v = values.get(g)!;
      const pct: Record<string, number | null> = {};
      let sum = 0;
      let used = 0;
      for (const f of FACTORS) {
        const x = v[f.key];
        pct[f.key] = x === null || x === undefined ? null : pctOf(f.key, f.dir, x);
        if (pct[f.key] !== null && w[f.w] > 0) {
          sum += w[f.w] * pct[f.key]!;
          used += w[f.w];
        }
      }
      const coverage = totalW ? Math.round((100 * used) / totalW) : 0;
      return { geo: g, values: v, pct, coverage, score: totalW && coverage >= MIN_COVERAGE ? sum / used : null };
    });
  }, [all.data, size.data, risk.data, w]);

  const sorted = sortRows(rows, sort.key, sort.dir, meta, (r, k) => (k === 'score' ? r.score : k === 'coverage' ? r.coverage : (r.values[k] ?? null)));
  const ranked = rows.filter((r) => r.score !== null).sort((a, b) => b.score! - a.score!);
  const rankOf = new Map(ranked.map((r, i) => [r.geo, i + 1]));
  const loading = all.isLoading || size.isLoading || risk.isLoading;

  const columns: Column<Row>[] = [
    { key: 'rank', header: '#', cell: (r) => <span className="num faint">{rankOf.get(r.geo) ?? '—'}</span> },
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    {
      key: 'score',
      header: th('Привлекательность', '0–100'),
      hint: GLOSSARY.attractiveness,
      align: 'r',
      sortable: true,
      cell: (r) =>
        r.score === null ? (
          <span className="faint" title={`Факторы покрывают ${r.coverage}% веса — меньше ${MIN_COVERAGE}%`}>н/д</span>
        ) : (
          <span className={`num ${r.score >= 65 ? 'tone-pos' : r.score <= 35 ? 'tone-neg' : ''}`} title={`Покрытие факторов ${r.coverage}%`}>{Math.round(r.score)}</span>
        ),
    },
    ...FACTORS.map<Column<Row>>((f) => ({
      key: f.key,
      header: th(f.label, f.key === 'risk' ? '0–100' : f.key === 'size' ? '€ ППС' : f.key === 'power' ? 'ЕС = 100' : f.key === 'comp' ? 'на 1000' : '%'),
      hint: f.tip,
      align: 'r',
      sortable: true,
      cell: (r) => {
        const p = r.pct[f.key];
        const cls = p === null || p === undefined ? '' : p >= 75 ? 'tone-pos' : p <= 25 ? 'tone-neg' : '';
        const title = p === null || p === undefined ? undefined : `Лучше, чем у ${Math.round(p)}% стран`;
        if (f.key === 'risk') return <RiskBadge row={risk.data?.rows.find((x) => x.geo === r.geo)} />;
        return <span className={cls} title={title}><Num v={r.values[f.key]} unit={f.unit} /></span>;
      },
    })),
    { key: 'coverage', header: th('Покрытие', '% веса'), hint: GLOSSARY.coverageWeight, align: 'r', sortable: true, cell: (r) => <span className="num faint">{r.coverage}</span> },
  ];

  return (
    <>
      <PageHead title={`Поиск рынка: ${naceName(meta, scope.nace)}`}>
        Где открывать этот бизнес: страны каталога по взвешенной оценке размера, роста, маржи, конкуренции и риска. {periodLabel(scope.period)}.
      </PageHead>
      <ScreenFilters>
        <h2>Веса факторов</h2>
        {FACTORS.map((f) => (
          <Slider key={f.key} label={f.label} value={w[f.w]} min={0} max={40} step={5} onChange={(v) => setW({ [f.w]: v } as Partial<typeof DEFAULTS>)} format={(v) => String(v)} />
        ))}
        <button type="button" className="btn ghost" onClick={reset}>Сбросить веса</button>
      </ScreenFilters>

      {loading ? (
        <Section title="Рейтинг стран"><div className="skeleton" style={{ height: 320 }} /></Section>
      ) : (
        <div className="grid">
          <Section title="Рейтинг стран" sub={`Топ по привлекательности; ${ranked.length} из ${rows.length} стран с оценкой`}>
            <Chart
              height={Math.max(160, Math.min(ranked.length, 12) * 26 + 20)}
              ariaLabel="Рейтинг привлекательности стран"
              option={{
                grid: { left: 8, right: 40, top: 8, bottom: 8, containLabel: true },
                tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${Math.round(v)} из 100` },
                xAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#eef1f5' } }, axisLabel: { fontSize: 11 } },
                yAxis: { type: 'category', inverse: true, data: ranked.slice(0, 12).map((r) => countryName(meta, r.geo)), axisTick: { show: false }, axisLine: { show: false } },
                series: [
                  {
                    type: 'bar',
                    barMaxWidth: 12,
                    data: ranked.slice(0, 12).map((r) => ({ value: r.score, itemStyle: { color: highlighted.has(r.geo) ? geoColor(r.geo, scope.geo, scope.compare) : '#9aa5b4', borderRadius: [0, 4, 4, 0] } })),
                    label: { show: true, position: 'right', fontSize: 11, color: '#0f1b2a', formatter: (p: { value: number }) => Math.round(p.value) },
                  },
                ],
              }}
            />
          </Section>
          <Section
            title="Все страны"
            foot={`Оценка 0–100 — взвешенный перцентиль по факторам (100 — лучшая страна по всем факторам). Зелёный — страна в верхней четверти по фактору, красный — в нижней. Без оценки, если факторы с данными покрывают меньше ${MIN_COVERAGE}% веса. Риск — см. «Обзор».`}
          >
            <DataTable caption="Поиск рынка" columns={columns} rows={sorted} rowKey={(r) => r.geo} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} maxHeight={560} />
          </Section>
        </div>
      )}
    </>
  );
}

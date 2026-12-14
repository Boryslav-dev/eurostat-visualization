import { useMemo, useState } from 'react';
import { useRegionSummary } from '../api/hooks.ts';
import type { RegionSummaryGroup } from '../api/types.ts';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { Section, States } from '../components/ui.tsx';
import { fmtValue, th } from '../lib/format.tsx';
import { sortRows } from './whiteSpots.tsx';

const vs = (v: number | null, m: number | null, unit: string) => (
  <>
    {fmtValue(v, unit)}
    {m !== null && <span className="faint xs"> / {fmtValue(m, unit)}</span>}
  </>
);

/** Region summary: which regional NACE groups are thin here and where a new business has the best odds. */
export function RegionSummary({ nuts, period, onGroup }: { nuts: string; period: string; onGroup: (g: string) => void }) {
  const q = useRegionSummary(nuts, period);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'score', dir: 'desc' });
  const rows = useMemo(() => sortRows(q.data?.groups ?? [], sort, (r, k) => (k === 'name' ? r.name : (r[k as keyof RegionSummaryGroup] as number | null))), [q.data, sort]);
  const columns: Column<RegionSummaryGroup>[] = [
    { key: 'name', header: 'Группа отраслей', sortable: true, cell: (r) => (<><span className="faint xs">{r.group}</span> {r.name}</>) },
    { key: 'score', header: th('Оценка', '0–100'), align: 'r', sortable: true, cell: (r) => (r.score === null ? <span className="faint">н/д</span> : <b className="num">{Math.round(r.score)}</b>) },
    { key: 'densityRatio', header: th('Фирм на 1000', 'регион / медиана'), align: 'r', sortable: true, cell: (r) => vs(r.density, r.densityMedian, 'per_1000') },
    { key: 's3', header: th('Выживаемость 3 г.', '%'), align: 'r', sortable: true, cell: (r) => vs(r.s3, r.s3Median, 'percent') },
    { key: 'netRate', header: th('Баланс', '%'), align: 'r', sortable: true, cell: (r) => vs(r.netRate, r.netRateMedian, 'percent') },
    { key: 'reasons', header: 'Почему', cell: (r) => <span className="xs">{r.reasons.join(', ') || '—'}</span> },
  ];
  return (
    <States q={q} empty={(d) => !d.groups.length}>
      {(d) => {
        const best = d.groups.filter((g) => g.score !== null && g.score >= 60).slice(0, 3);
        const thin = d.groups.filter((g) => g.densityRatio !== null && g.densityRatio <= 0.8).sort((a, b) => a.densityRatio! - b.densityRatio!);
        return (
          <Section
            title={`Сводка региона: ${d.name}`}
            sub={[
              d.population !== null ? `население ${fmtValue(d.population, 'persons')}` : null,
              d.income ? `доход на жителя ${fmtValue(d.income.value, 'number')} PPS (${d.income.nuts2}, ${d.income.period})` : null,
              `сравнение с медианой регионов страны`,
            ].filter(Boolean).join('; ')}
            foot="Оценка — та же, что в «Белых пятнах»: перцентиль среди регионов страны по плотности фирм (двойной вес), выживаемости и балансу открытий. Региональная статистика есть только по укрупнённым группам NACE. Нажмите на строку, чтобы открыть группу на карте."
          >
            <div className="grid cols-2">
              <div>
                <h3>Где выгоднее открываться</h3>
                {best.length ? (
                  <ul>{best.map((g) => <li key={g.group}><b>{g.name}</b> — оценка {Math.round(g.score!)}{g.reasons.length ? `: ${g.reasons.join(', ')}` : ''}</li>)}</ul>
                ) : (
                  <p className="muted">Ни одна группа не набирает 60 из 100 — заметных преимуществ перед другими регионами нет.</p>
                )}
              </div>
              <div>
                <h3>Чего здесь мало</h3>
                {thin.length ? (
                  <ul>{thin.map((g) => <li key={g.group}><b>{g.name}</b> — {fmtValue(g.density, 'per_1000')} фирм на 1000 жителей, в {fmtValue(1 / g.densityRatio!, 'number')} раза меньше медианы</li>)}</ul>
                ) : (
                  <p className="muted">Нет групп, где фирм на жителя заметно (на 20%+) меньше медианы регионов.</p>
                )}
              </div>
            </div>
            <DataTable caption="Группы отраслей в регионе" columns={columns} rows={rows} rowKey={(r) => r.group} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} onRowClick={(r) => onGroup(r.group)} />
          </Section>
        );
      }}
    </States>
  );
}

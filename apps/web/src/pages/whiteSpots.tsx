import { useMemo, useState } from 'react';
import { useTourism } from '../api/hooks.ts';
import type { Regions } from '../api/types.ts';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { Section } from '../components/ui.tsx';
import { fmtValue, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';

/** Factors for a new point: dir +1 — higher is better. */
const FACTORS = [
  { key: 'density', label: 'мало фирм на жителя', dir: -1, weight: 2 },
  { key: 's3', label: 'высокая выживаемость', dir: 1, weight: 1 },
  { key: 'netRate', label: 'фирм становится больше', dir: 1, weight: 1 },
  { key: 'tourism', label: 'много туристов', dir: 1, weight: 1 },
] as const;

/** Percentile within the country's regions; ties count half. */
function pctOf(values: number[], v: number, dir: number) {
  if (values.length < 4) return null;
  const better = values.filter((x) => dir * x < dir * v).length;
  const ties = values.filter((x) => x === v).length;
  return (100 * (better + 0.5 * Math.max(0, ties - 1))) / (values.length - 1);
}

/** Sort with missing values last regardless of direction. */
export function sortRows<R>(rows: R[], sort: { key: string; dir: 'asc' | 'desc' }, val: (r: R, key: string) => number | string | null): R[] {
  return [...rows].sort((a, b) => {
    const va = val(a, sort.key);
    const vb = val(b, sort.key);
    if (va === null) return vb === null ? 0 : 1;
    if (vb === null) return -1;
    const c = typeof va === 'string' ? va.localeCompare(String(vb)) : va - (vb as number);
    return sort.dir === 'asc' ? c : -c;
  });
}

export function WhiteSpots({ data, onSelect }: { data: Regions; onSelect: (nuts: string) => void }) {
  const [scope] = useScope();
  const tour = useTourism(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'score', dir: 'desc' });
  const rows = useMemo(() => {
    const tourBy = new Map((tour.data?.regions.rows ?? []).map((r) => [r.nuts, r.perThousand]));
    const raw = data.rows.map((r) => ({
      nuts: r.nuts,
      name: r.name,
      v: {
        density: r.metrics.density?.value ?? null,
        s3: r.metrics.s3?.value ?? null,
        netRate: r.metrics.netRate?.value ?? null,
        tourism: tourBy.get(r.nuts) ?? null,
      } as Record<string, number | null>,
    }));
    const cols = Object.fromEntries(FACTORS.map((f) => [f.key, raw.map((r) => r.v[f.key]).filter((x): x is number => x !== null)]));
    return raw
      .map((r) => {
        const parts = FACTORS.map((f) => ({ f, p: r.v[f.key] === null ? null : pctOf(cols[f.key]!, r.v[f.key]!, f.dir) })).filter((x) => x.p !== null);
        const w = parts.reduce((s, x) => s + x.f.weight, 0);
        // Density is the core of a white spot: without it the region is not scored.
        const score = parts.some((x) => x.f.key === 'density') && parts.length >= 2 ? parts.reduce((s, x) => s + x.f.weight * x.p!, 0) / w : null;
        return { ...r, score, reasons: parts.filter((x) => x.p! >= 70).map((x) => x.f.label) };
      })
      .filter((r) => r.score !== null);
  }, [data, tour.data]);
  type Row = (typeof rows)[number];
  const sorted = useMemo(() => sortRows(rows, sort, (r, k) => (k === 'name' ? r.name : k === 'score' ? r.score : (r.v[k] ?? null))), [rows, sort]);
  const columns: Column<Row>[] = [
    { key: 'name', header: 'Регион', sortable: true, cell: (r) => (<><span className="faint xs">{r.nuts}</span> {r.name}</>) },
    { key: 'score', header: th('Оценка', '0–100'), align: 'r', sortable: true, cell: (r) => <span className="num">{Math.round(r.score!)}</span> },
    { key: 'density', header: th('Фирм на 1000', 'жит.'), align: 'r', sortable: true, cell: (r) => fmtValue(r.v.density, 'per_1000') },
    { key: 's3', header: th('Выживаемость', '%'), align: 'r', sortable: true, cell: (r) => fmtValue(r.v.s3, 'percent') },
    { key: 'netRate', header: th('Баланс', '%'), align: 'r', sortable: true, cell: (r) => fmtValue(r.v.netRate, 'percent') },
    { key: 'tourism', header: th('Туристы', 'на 1000'), align: 'r', sortable: true, cell: (r) => (r.v.tourism === null ? 'н/д' : fmtValue(r.v.tourism, 'persons')) },
    { key: 'reasons', header: 'Почему', cell: (r) => <span className="xs">{r.reasons.join(', ') || '—'}</span> },
  ];

  if (!rows.length) return null;
  return (
    <Section
      title="Белые пятна: где открывать точку"
      sub={`${data.regionGroupName ? `Группа «${data.regionGroupName}»: ` : ''}регионы, где меньше фирм на жителя, выше выживаемость, фирм становится больше и много туристов`}
      foot="Оценка 0–100 — взвешенный перцентиль среди регионов страны (плотность фирм — двойной вес). Туристы — ночёвки на 1000 жителей. Это кандидаты для проверки на месте («Проверка точки»), а не готовое решение."
    >
      <DataTable caption="Белые пятна" columns={columns} rows={sorted} rowKey={(r) => r.nuts} sort={sort.key} dir={sort.dir} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))} onRowClick={(r) => onSelect(r.nuts)} maxHeight={360} />
    </Section>
  );
}

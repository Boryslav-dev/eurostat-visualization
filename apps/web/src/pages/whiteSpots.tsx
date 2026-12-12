import { useMemo } from 'react';
import { useTourism } from '../api/hooks.ts';
import type { Regions } from '../api/types.ts';
import { Section } from '../components/ui.tsx';
import { fmtValue } from '../lib/format.tsx';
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

export function WhiteSpots({ data, onSelect }: { data: Regions; onSelect: (nuts: string) => void }) {
  const [scope] = useScope();
  const tour = useTourism(scope);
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
      .filter((r) => r.score !== null)
      .sort((a, b) => b.score! - a.score!)
      .slice(0, 8);
  }, [data, tour.data]);

  if (!rows.length) return null;
  return (
    <Section
      title="Белые пятна: где открывать точку"
      sub={`${data.regionGroupName ? `Группа «${data.regionGroupName}»: ` : ''}регионы, где меньше фирм на жителя, выше выживаемость, фирм становится больше и много туристов`}
      foot="Оценка 0–100 — взвешенный перцентиль среди регионов страны (плотность фирм — двойной вес). Туристы — ночёвки на 1000 жителей. Это кандидаты для проверки на месте («Проверка точки»), а не готовое решение."
    >
      <table className="dt plain">
        <thead>
          <tr>
            <th>Регион</th>
            <th className="r">Оценка</th>
            <th className="r">Фирм на 1000</th>
            <th className="r">Выживаемость</th>
            <th className="r">Туристы на 1000</th>
            <th>Почему</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.nuts} onClick={() => onSelect(r.nuts)} style={{ cursor: 'pointer' }}>
              <td><span className="faint xs">{r.nuts}</span> {r.name}</td>
              <td className="r num">{Math.round(r.score!)}</td>
              <td className="r num">{fmtValue(r.v.density, 'per_1000')}</td>
              <td className="r num">{fmtValue(r.v.s3, 'percent')}</td>
              <td className="r num">{r.v.tourism === null ? 'н/д' : fmtValue(r.v.tourism, 'persons')}</td>
              <td className="xs">{r.reasons.join(', ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

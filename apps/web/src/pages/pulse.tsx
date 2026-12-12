import { useMemo, useState } from 'react';
import { GLOSSARY } from '../lib/glossary.ts';
import { useMeta, usePulse } from '../api/hooks.ts';
import type { GeoSeries, Pulse } from '../api/types.ts';
import { Chart } from '../components/Chart.tsx';
import { DataTable, type Column } from '../components/DataTable.tsx';
import { countryName, naceName, Section, States } from '../components/ui.tsx';
import { Num, th } from '../lib/format.tsx';
import { useScope } from '../state/scope.ts';
import { linesOption, PageHead } from './common.tsx';

type Row = Pulse['table'][number];
const ADJ: Record<string, string> = { SCA: 'с поправкой на сезон и календарь', NSA: 'без сезонной поправки' };

export function PulsePage() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const q = usePulse(scope);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'regYoY', dir: 'desc' });
  const highlighted = useMemo(() => new Set([scope.geo, ...scope.compare]), [scope.geo, scope.compare]);

  const columns: Column<Row>[] = [
    { key: 'geo', header: 'Страна', sortable: true, cell: (r) => <span style={{ fontWeight: highlighted.has(r.geo) ? 600 : 400 }}>{countryName(meta, r.geo)}</span> },
    { key: 'period', header: 'Квартал', cell: (r) => <span className="num">{r.period}</span> },
    { key: 'regYoY', header: th('Регистрации', '% г/г'), hint: GLOSSARY.regYoY, align: 'r', sortable: true, cell: (r) => <Num v={r.regYoY} unit="percent" metric="regYoY" period={r.period} /> },
    { key: 'bkrYoY', header: th('Банкротства', '% г/г'), hint: GLOSSARY.bkrYoY, align: 'r', sortable: true, cell: (r) => <Num v={r.bkrYoY} unit="percent" metric="bkrYoY" period={r.period} /> },
  ];

  return (
    <>
      <PageHead title={`Пульс рынка: ${countryName(meta, scope.geo)}`}>
        Регистрации новых компаний и банкротства по кварталам — самые свежие данные о бизнесе, на 1–2 года раньше годовой демографии. Индекс, 2021 = 100.
      </PageHead>
      <States q={q} empty={(d) => !d.series.some((s) => s.registrations.points.length || s.bankruptcies.points.length)}>
        {(d) => {
          const toSeries = (k: 'registrations' | 'bankruptcies'): GeoSeries[] => d.series.map((s) => ({ geo: s.geo, adjustment: s[k].adjustment, dataset: 'sts_rb_q', points: s[k].points }));
          const adj = [...new Set(d.series.map((s) => s.registrations.adjustment).filter(Boolean))].map((a) => ADJ[a!] ?? a).join('; ');
          const rows = [...d.table].sort((a, b) => {
            const k = sort.key as keyof Row;
            const av = a[k];
            const bv = b[k];
            if (av === null) return 1;
            if (bv === null) return -1;
            const c = typeof av === 'string' ? countryName(meta, av).localeCompare(countryName(meta, bv as string)) : (av as number) - (bv as number);
            return sort.dir === 'asc' ? c : -c;
          });
          return (
            <div className="grid">
              {!d.group.exact && (
                <div className="banner warn small">
                  Eurostat публикует регистрации и банкротства только по крупным группам. Для «{naceName(meta, d.nace)}» показана группа «{d.group.label}».
                </div>
              )}
              <div className="grid cols-2">
                <Section title="Регистрации компаний" sub={`${d.group.label}; ${adj}`} foot="Рост — больше новых компаний на рынке.">
                  <Chart height={300} ariaLabel="Регистрации компаний по кварталам" option={linesOption(toSeries('registrations'), scope, meta, 'index', { base100: true })} />
                </Section>
                <Section title="Банкротства" sub={`${d.group.label}; ${adj}`} foot="Рост — больше компаний объявляют о банкротстве.">
                  <Chart height={300} ariaLabel="Банкротства по кварталам" option={linesOption(toSeries('bankruptcies'), scope, meta, 'index', { base100: true })} />
                </Section>
              </div>
              <Section
                title="Последний квартал к тому же кварталу прошлого года"
                sub={`${d.group.label}; все страны с данными`}
                foot="Сравнение с тем же кварталом прошлого года по данным без сезонной поправки. Зелёный — хороший знак (регистрации растут или банкротства снижаются), красный — плохой; стрелка — рост или снижение. Изменения в пределах ±2% без цвета."
              >
                <DataTable
                  caption="Пульс рынка"
                  columns={columns}
                  rows={rows}
                  rowKey={(r) => r.geo}
                  sort={sort.key}
                  dir={sort.dir}
                  onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
                  maxHeight={520}
                />
              </Section>
            </div>
          );
        }}
      </States>
    </>
  );
}

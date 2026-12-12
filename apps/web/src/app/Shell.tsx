import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useMeta } from '../api/hooks.ts';
import { apiUrl } from '../api/client.ts';
import { CompareChips, CountrySelect, FiltersSlot, NaceCombobox, periodLabel, SelectField, naceName, countryName } from '../components/ui.tsx';
import { periodBounds, useScope, YEARS } from '../state/scope.ts';
import { Guide } from './Guide.tsx';

export const TAB_GROUPS = [
  { label: 'Рынки', tabs: [ ['conclusions', 'Выводы'], ['overview', 'Обзор'], ['compare', 'Сравнение'], ['screener', 'Поиск ниш'], ['regions', 'Регионы'], ['finder', 'Поиск рынка'], ['pulse', 'Пульс'] ] },
  { label: 'Среда', tabs: [ ['demand', 'Спрос'], ['costs', 'Издержки'], ['tourism', 'Туризм'], ['regulation', 'Открытие бизнеса'], ['outlook', 'Прогнозы'] ] },
  { label: 'Проект', tabs: [ ['model', 'Экономика'], ['local', 'Проверка точки'], ['profile', 'Профиль'] ] },
  { label: 'Данные', tabs: [ ['quality', 'Источники'] ] },
] as const;

function Context() {
  const { data: meta } = useMeta();
  const [scope, setScope] = useScope();
  return (
    <div className="context" aria-label="Контекст">
      <h2>Контекст</h2>
      <CountrySelect id="ctx-geo" meta={meta} value={scope.geo} onChange={(geo) => setScope({ geo })} />
      <NaceCombobox meta={meta} value={scope.nace} onChange={(nace) => setScope({ nace })} />
      <PeriodRange value={scope.period} onChange={(period) => setScope({ period })} />
      <CompareChips meta={meta} primary={scope.geo} value={scope.compare} onChange={(compare) => setScope({ compare })} />
    </div>
  );
}

function PeriodRange({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  const [from, to] = periodBounds(value);
  const set = (f: string, t: string) => {
    const [a, b] = f <= t ? [f, t] : [t, f];
    onChange(a === b ? a : `${a}-${b}`);
  };
  const opts = YEARS.map((y) => ({ value: y, label: y }));
  return (
    <fieldset className="period">
      <legend>Период</legend>
      <div className="period-row">
        <SelectField id="ctx-from" label="С" value={from} onChange={(v) => set(v, to < v ? v : to)} options={opts} />
        <SelectField id="ctx-to" label="По" value={to} onChange={(v) => set(from > v ? v : from, v)} options={opts} />
      </div>
      <p className="hint">
        {from === to
          ? 'Значения за один год.'
          : 'Абсолютные значения за период: потоки (открытия, закрытия, оборот) суммируются, численность фирм — на конец периода, доли — к началу. Если хотя бы одного года нет, показатель не считается.'}{' '}
        Демография и финансы — до 2024.
      </p>
    </fieldset>
  );
}

export function Shell() {
  const { data: meta } = useMeta();
  const [scope] = useScope();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    setMenu(false);
    setSheet(false);
  }, [loc.pathname]);

  const csvHref = apiUrl('/exports/markets.csv', { mode: 'country', nace: scope.nace, period: scope.period, sort: 'netRate', dir: 'desc' });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt('Ссылка на текущий вид', window.location.href);
    }
  };
  const tabs = (
    <nav className="tabs" aria-label="Разделы">
      {TAB_GROUPS.map((g) => (
        <div className="tab-group" key={g.label} role="group" aria-label={g.label}>
          <span className="tab-group-label" aria-hidden>{g.label}</span>
          <div className="tab-row">
            {g.tabs.map(([path, label]) => (
              <NavLink key={path} className="tab" to={{ pathname: `/${path}`, search: loc.search }}>
                {label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="shell">
      <header className="header">
        <button className="hbtn menu-btn" aria-label="Меню разделов" aria-expanded={menu} onClick={() => setMenu(true)}>
          ☰
        </button>
        <div className="brand">
          <b>Business Atlas Europe</b>
          <span>рынки, отрасли и регионы по открытым данным</span>
        </div>
        <div className="header-spacer" />
        {meta && (
          <div className="snap" title={`Снимок данных ${meta.snapshotId}`}>
            <strong>Данные от {new Date(meta.snapshotCreatedAt).toLocaleDateString('ru-RU')}</strong>
            <span>{meta.snapshotId}</span>
          </div>
        )}
        <button className="hbtn guide-btn" onClick={() => setGuide(true)} aria-haspopup="dialog">
          <span aria-hidden>?</span> <span className="hide-s">Руководство</span>
        </button>
        <a className="hbtn hide-m" href={csvHref} download>
          CSV
        </a>
        <button className="hbtn" onClick={copy}>
          {copied ? 'Скопировано' : <><span className="hide-s">Ссылка на вид</span><span className="show-s">Ссылка</span></>}
        </button>
      </header>
      {tabs}
      <div className={`body${collapsed ? ' collapsed' : ''}`}>
        <aside className={`sidebar${sheet ? ' open' : ''}`} aria-label="Фильтры">
          <button className="collapse-btn" onClick={() => (sheet ? setSheet(false) : setCollapsed((c) => !c))} aria-label={collapsed ? 'Показать фильтры' : 'Скрыть фильтры'}>
            {sheet ? 'Готово' : collapsed ? '»' : '«'}
          </button>
          <Context />
          <div className="screen-filters" ref={setSlot} />
        </aside>
        <main className="main" id="main">
          <FiltersSlot.Provider value={slot}>
            <Outlet />
          </FiltersSlot.Provider>
        </main>
      </div>
      <div className="sheet-bar">
        <span className="small">
          {countryName(meta, scope.geo)} · {scope.nace} · {periodLabel(scope.period)}
          <span className="sr-only">{naceName(meta, scope.nace)}</span>
        </span>
        <button className="btn primary" onClick={() => setSheet(true)}>
          Фильтры
        </button>
      </div>
      {sheet && <div className="overlay" onClick={() => setSheet(false)} />}
      {guide && <Guide onClose={() => setGuide(false)} />}
      {menu && (
        <>
          <div className="overlay" onClick={() => setMenu(false)} />
          <div className="drawer left" role="dialog" aria-label="Разделы">
            <div className="drawer-head">
              <b>Разделы</b>
              <button className="btn ghost" onClick={() => setMenu(false)}>
                Закрыть
              </button>
            </div>
            <div className="drawer-body">
              {TAB_GROUPS.map((g) => (
                <div key={g.label} className="drawer-group">
                  <div className="drawer-group-label">{g.label}</div>
                  {g.tabs.map(([path, label]) => (
                    <NavLink key={path} className="tab" to={{ pathname: `/${path}`, search: loc.search }}>
                      {label}
                    </NavLink>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { PERIODS } from '@atlas/domain';
import { useMeta } from '../api/hooks.ts';
import { apiUrl } from '../api/client.ts';
import { CompareChips, CountrySelect, FiltersSlot, NaceCombobox, periodLabel, SelectField, naceName, countryName } from '../components/ui.tsx';
import { useScope } from '../state/scope.ts';

export const TAB_GROUPS = [
  { label: 'Рынки', tabs: [ ['overview', 'Обзор'], ['compare', 'Сравнение'], ['screener', 'Поиск ниш'], ['regions', 'Регионы'] ] },
  { label: 'Среда', tabs: [ ['demand', 'Спрос и динамика'], ['regulation', 'Налоги и труд'] ] },
  { label: 'Проект', tabs: [ ['model', 'Экономика проекта'], ['local', 'Локальная проверка'] ] },
  { label: 'Данные', tabs: [ ['quality', 'Качество и источники'] ] },
] as const;

function Context() {
  const { data: meta } = useMeta();
  const [scope, setScope] = useScope();
  return (
    <div className="context" aria-label="Контекст">
      <h2>Контекст</h2>
      <CountrySelect id="ctx-geo" meta={meta} value={scope.geo} onChange={(geo) => setScope({ geo })} />
      <NaceCombobox meta={meta} value={scope.nace} onChange={(nace) => setScope({ nace })} />
      <SelectField
        id="ctx-period"
        label="Период"
        value={scope.period}
        onChange={(v) => setScope({ period: v as typeof scope.period })}
        options={PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
      />
      <CompareChips meta={meta} primary={scope.geo} value={scope.compare} onChange={(compare) => setScope({ compare })} />
    </div>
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
        <div className="tab-group" key={g.label}>
          <span className="tab-group-label">{g.label}</span>
          {g.tabs.map(([path, label]) => (
            <NavLink key={path} className="tab" to={{ pathname: `/${path}`, search: loc.search }}>
              {label}
            </NavLink>
          ))}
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
        <a className="hbtn hide-m" href={csvHref} download>
          CSV
        </a>
        <button className="hbtn" onClick={copy}>
          {copied ? 'Скопировано' : 'Ссылка на вид'}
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
                <div key={g.label}>
                  <div className="faint xs">{g.label}</div>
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

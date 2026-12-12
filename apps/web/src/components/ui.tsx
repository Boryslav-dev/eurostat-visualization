import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as Popover from '@radix-ui/react-popover';
import type { UseQueryResult } from '@tanstack/react-query';
import { MAX_COMPARE_COUNTRIES } from '@atlas/domain';
import { ApiError } from '../api/client.ts';
import type { Meta } from '../api/types.ts';
import { geoColor } from './Chart.tsx';

export function Section({ title, sub, actions, children, foot }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h3>{title}</h3>
          {sub && <div className="sub">{sub}</div>}
        </div>
        {actions}
      </div>
      {children}
      {foot && <div className="section-foot">{foot}</div>}
    </section>
  );
}

/** Loading / error / empty / stale wrapper for a query. Previous data stays visible (dimmed) while the next loads. */
export function States<T>({ q, empty, height = 160, children }: { q: UseQueryResult<T>; empty?: (d: T) => boolean; height?: number; children: (d: T) => ReactNode }) {
  if (q.isError && !q.data) {
    const e = q.error;
    const msg = e instanceof ApiError ? `${e.problem?.title ?? 'Ошибка'}: ${e.message}` : 'Не удалось загрузить данные. Проверьте соединение и обновите страницу.';
    return (
      <div className="state error" role="alert">
        {msg}
        {e instanceof ApiError && e.problem?.requestId && <span className="xs faint">ID запроса: {e.problem.requestId}</span>}
      </div>
    );
  }
  if (!q.data) return <div className="skeleton" style={{ height }} aria-busy="true" aria-label="Загрузка" />;
  if (empty?.(q.data)) return <div className="state">Нет данных для выбранных условий. Измените страну, отрасль или период.</div>;
  return (
    <div className={q.isPlaceholderData ? 'stale' : undefined}>
      {q.isPlaceholderData && (
        <span className="badge info stale-badge" role="status">
          обновляется…
        </span>
      )}
      <div className={q.isPlaceholderData ? 'stale-content' : undefined}>{children(q.data)}</div>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

export function SelectField({ label, value, onChange, options, id }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; id: string }) {
  return (
    <Field label={label} id={id}>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Optional number: empty input = no filter (null), never 0. */
export function NumberField({ label, value, onChange, id, step = 1, suffix, min }: { label: string; value: number | null; onChange: (v: number | null) => void; id: string; step?: number; suffix?: string; min?: number }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(value === null ? '' : String(value));
  }
  return (
    <Field label={suffix ? `${label}, ${suffix}` : label} id={id}>
      <input
        id={id}
        className="input num"
        inputMode="decimal"
        value={text}
        min={min}
        step={step}
        placeholder="—"
        onChange={(e) => {
          setText(e.target.value);
          const raw = e.target.value.replace(',', '.').trim();
          if (raw === '') return onChange(null);
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
      />
    </Field>
  );
}

export function Slider({ label, value, onChange, min = 0, max = 100, step = 1, format }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; format?: (v: number) => string }) {
  return (
    <label className="slider small">
      <span>{label}</span>
      <span className="num muted">{format ? format(value) : value}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export const periodLabel = (p: string) => (p === 'avg' ? 'ср. 2021–2024' : p.includes('-') ? `${p.replace('-', '–')} (за период)` : p);

export function countryName(meta: Meta | undefined, code: string) {
  return meta?.countries.find((c) => c.code === code)?.nameRu ?? code;
}
export function naceName(meta: Meta | undefined, code: string) {
  return meta?.nace.find((n) => n.code === code)?.nameRu ?? code;
}

/** Searchable NACE picker (code or name), sections first then their children. */
export function NaceCombobox({ meta, value, onChange, label = 'Отрасль (NACE)', filter }: { meta: Meta | undefined; value: string; onChange: (v: string) => void; label?: string; filter?: (code: string) => boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const items = useMemo(() => {
    const all = (meta?.nace ?? []).filter((n) => !filter || filter(n.code));
    const needle = q.trim().toLowerCase();
    return needle ? all.filter((n) => n.code.toLowerCase().includes(needle) || n.nameRu.toLowerCase().includes(needle)) : all;
  }, [meta, q, filter]);
  const pick = (code: string) => {
    onChange(code);
    setOpen(false);
    setQ('');
  };
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger className="combo-trigger" aria-label={`${label}: ${naceName(meta, value)}`}>
          <span>{naceName(meta, value)}</span>
          <span className="code">{value}</span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="combo-pop" align="start" sideOffset={4}>
            <input
              autoFocus
              className="input"
              placeholder="Код или название: I56, рестораны…"
              value={q}
              role="combobox"
              aria-expanded
              aria-controls="nace-list"
              aria-activedescendant={items[active] ? `nace-${items[active].code}` : undefined}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(items.length - 1, a + 1)));
                if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
                if (e.key === 'Enter' && items[active]) (e.preventDefault(), pick(items[active].code));
              }}
            />
            <ul className="combo-list" id="nace-list" role="listbox">
              {items.slice(0, 300).map((n, i) => (
                <li
                  key={n.code}
                  id={`nace-${n.code}`}
                  role="option"
                  aria-selected={i === active || n.code === value}
                  className={n.parent && !n.isRegionGroup ? 'child' : undefined}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(n.code)}
                >
                  <span className="code">{n.code}</span>
                  <span>{n.nameRu}</span>
                </li>
              ))}
              {items.length === 0 && <li className="faint">Ничего не найдено</li>}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function CountrySelect({ meta, value, onChange, label = 'Страна', id, allowEu = true }: { meta: Meta | undefined; value: string; onChange: (v: string) => void; label?: string; id: string; allowEu?: boolean }) {
  const opts = (meta?.countries ?? []).filter((c) => allowEu || c.kind === 'country');
  return (
    <SelectField
      id={id}
      label={label}
      value={value}
      onChange={onChange}
      options={opts.length ? opts.map((c) => ({ value: c.code, label: c.kind === 'eu_aggregate' ? 'ЕС-27 (агрегат)' : c.nameRu })) : [{ value, label: value }]}
    />
  );
}

export function CompareChips({ meta, primary, value, onChange }: { meta: Meta | undefined; primary: string; value: string[]; onChange: (v: string[]) => void }) {
  const list = value.filter((g) => g !== primary);
  const available = (meta?.countries ?? []).filter((c) => c.kind === 'country' && c.code !== primary && !list.includes(c.code));
  const full = list.length >= MAX_COMPARE_COUNTRIES;
  return (
    <div className="field">
      <span className="field-label">
        Сравнить с ({list.length}/{MAX_COMPARE_COUNTRIES}) и ЕС-27
      </span>
      <div className="chips">
        {list.map((g) => (
          <span className="chip" key={g}>
            <span className="dot" style={{ background: geoColor(g, primary, list) }} />
            {countryName(meta, g)}
            <button type="button" aria-label={`Убрать ${countryName(meta, g)}`} onClick={() => onChange(list.filter((x) => x !== g))}>
              ×
            </button>
          </span>
        ))}
        {!full && (
          <select className="chip add" value="" aria-label="Добавить страну сравнения" onChange={(e) => e.target.value && onChange([...list, e.target.value])}>
            <option value="">+ страна</option>
            {available.map((c) => (
              <option key={c.code} value={c.code}>
                {c.nameRu}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

/* ---- Screen filters slot: pages portal their filters into the sidebar ---- */
export const FiltersSlot = createContext<HTMLElement | null>(null);
export function ScreenFilters({ children }: { children: ReactNode }) {
  const el = useContext(FiltersSlot);
  return el ? createPortal(children, el) : null;
}

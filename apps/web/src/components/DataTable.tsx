import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface Column<R> {
  key: string;
  header: ReactNode;
  cell: (r: R) => ReactNode;
  align?: 'r';
  sortable?: boolean;
  sticky?: boolean;
  group?: string;
  /** Plain-language explanation shown as a header tooltip. */
  hint?: string;
}

/** Fixed-position tooltip under a header cell; a portal so the table's scroll box doesn't clip it. */
function HeaderTip({ text, rect }: { text: string; rect: DOMRect }) {
  const w = 300;
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), window.innerWidth - w - 8);
  const flip = rect.bottom + 160 > window.innerHeight;
  const style = flip ? { left, bottom: window.innerHeight - rect.top + 8, width: w } : { left, top: rect.bottom + 8, width: w };
  return createPortal(
    <div className="th-tip" role="tooltip" style={style}>
      {text}
    </div>,
    document.body,
  );
}

/** Table with keyboard-sortable headers (buttons with aria-sort) and optional column groups. */
export function DataTable<R>({
  columns,
  rows,
  rowKey,
  sort,
  dir,
  onSort,
  onRowClick,
  selected,
  caption,
  maxHeight,
}: {
  columns: Column<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  sort?: string;
  dir?: 'asc' | 'desc';
  onSort?: (key: string) => void;
  onRowClick?: (r: R) => void;
  selected?: string | null;
  caption?: string;
  maxHeight?: number;
}) {
  const groups: { name: string; span: number }[] = [];
  const groupStart = new Set<string>();
  if (columns.some((c) => c.group)) {
    columns.forEach((c, i) => {
      const g = c.group ?? '';
      const last = groups[groups.length - 1];
      if (last && last.name === g) last.span++;
      else {
        groups.push({ name: g, span: 1 });
        if (i > 0) groupStart.add(c.key);
      }
    });
  }
  const uid = useId();
  const [tip, setTip] = useState<{ key: string; rect: DOMRect } | null>(null);
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [tip]);
  const labelCls = (c: Column<R>) => `th-label${c.hint ? ' has-hint' : ''}`;
  const label = (c: Column<R>) => (typeof c.header === 'string' ? <span className="th-name">{c.header}</span> : c.header);
  const cls = (c: Column<R>) => [c.align, c.sticky && 'sticky-col', groupStart.has(c.key) && 'gstart'].filter(Boolean).join(' ') || undefined;
  return (
    <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
      <table className="dt">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          {groups.length > 0 && (
            <tr className="groups">
              {groups.map((g, i) => (
                <th key={i} colSpan={g.span} className={i === 0 ? 'sticky-col' : 'gstart'}>
                  {g.name}
                </th>
              ))}
            </tr>
          )}
          <tr>
            {columns.map((c) => {
              const active = sort === c.key;
              const ariaSort = active ? (dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined;
              return (
                <th
                  key={c.key}
                  className={cls(c)}
                  aria-sort={ariaSort}
                  scope="col"
                  onMouseEnter={c.hint ? (e) => setTip({ key: c.key, rect: e.currentTarget.getBoundingClientRect() }) : undefined}
                  onMouseLeave={c.hint ? () => setTip(null) : undefined}
                  onFocus={c.hint ? (e) => setTip({ key: c.key, rect: e.currentTarget.getBoundingClientRect() }) : undefined}
                  onBlur={c.hint ? () => setTip(null) : undefined}
                >
                  {c.sortable && onSort ? (
                    <button type="button" onClick={() => onSort(c.key)} aria-describedby={c.hint ? `${uid}-${c.key}` : undefined}>
                      <span className={labelCls(c)}>{label(c)}</span>
                      {'⁠'}
                      <span className={`th-sort${active ? ' on' : ''}`} aria-hidden>{active ? (dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  ) : (
                    <span className={labelCls(c)} tabIndex={c.hint ? 0 : undefined} aria-describedby={c.hint ? `${uid}-${c.key}` : undefined}>
                      {label(c)}
                    </span>
                  )}
                  {c.hint && <span id={`${uid}-${c.key}`} className="sr-only">{c.hint}</span>}
                  {c.hint && tip?.key === c.key && <HeaderTip text={c.hint} rect={tip.rect} />}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const k = rowKey(r);
            return (
              <tr
                key={k}
                className={[onRowClick && 'clickable', selected === k && 'sel'].filter(Boolean).join(' ') || undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onRowClick(r)) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cls(c)}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

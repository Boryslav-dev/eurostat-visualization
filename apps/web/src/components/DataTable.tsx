import type { ReactNode } from 'react';

export interface Column<R> {
  key: string;
  header: ReactNode;
  cell: (r: R) => ReactNode;
  align?: 'r';
  sortable?: boolean;
  sticky?: boolean;
  group?: string;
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
                <th key={c.key} className={cls(c)} aria-sort={ariaSort} scope="col">
                  {c.sortable && onSort ? (
                    <button type="button" onClick={() => onSort(c.key)}>
                      <span className="th-label">{c.header}</span>
                      <span className={`th-sort${active ? ' on' : ''}`} aria-hidden>{active ? (dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  ) : (
                    <span className="th-label">{c.header}</span>
                  )}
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

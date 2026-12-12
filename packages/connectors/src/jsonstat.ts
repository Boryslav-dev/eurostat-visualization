export interface JsonStatRow {
  coords: Record<string, string>;
  value: number | null;
  status: string | null;
}

export interface DecodedJsonStat {
  label: string | null;
  datasetUpdated: string | null;
  dims: string[];
  size: number[];
  categories: Record<string, string[]>;
  categoryLabels: Record<string, Record<string, string>>;
  rows: JsonStatRow[];
}

interface JsonStatDoc {
  label?: string;
  updated?: string;
  id: string[];
  size: number[];
  dimension: Record<string, { category: { index?: Record<string, number> | string[]; label?: Record<string, string> } }>;
  value: Record<string, number | null> | (number | null)[];
  status?: Record<string, string> | (string | null)[];
}

export class JsonStatError extends Error {}

function categoryOrder(cat: { index?: Record<string, number> | string[]; label?: Record<string, string> }): string[] {
  if (Array.isArray(cat.index)) return cat.index;
  if (cat.index) {
    const out: string[] = [];
    for (const [code, pos] of Object.entries(cat.index)) out[pos] = code;
    return out;
  }
  // Single-category dimension may omit index.
  return Object.keys(cat.label ?? {});
}

/** Decode a JSON-stat 2.0 dataset (sparse or dense value/status) into coordinate rows. */
export function decodeJsonStat(input: unknown): DecodedJsonStat {
  const doc = input as JsonStatDoc;
  if (!doc || !Array.isArray(doc.id) || !Array.isArray(doc.size) || doc.id.length !== doc.size.length) {
    throw new JsonStatError('Not a JSON-stat dataset: id/size missing or inconsistent');
  }
  const dims = doc.id;
  const categories: Record<string, string[]> = {};
  const categoryLabels: Record<string, Record<string, string>> = {};
  dims.forEach((d, i) => {
    const dim = doc.dimension?.[d];
    if (!dim) throw new JsonStatError(`Dimension ${d} missing`);
    const order = categoryOrder(dim.category);
    if (order.length !== doc.size[i]) throw new JsonStatError(`Dimension ${d}: ${order.length} categories but size ${doc.size[i]}`);
    categories[d] = order;
    categoryLabels[d] = dim.category.label ?? {};
  });

  const total = doc.size.reduce((a, b) => a * b, 1);
  const valueAt = (i: number): number | null => {
    const v = Array.isArray(doc.value) ? doc.value[i] : doc.value?.[String(i)];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const statusAt = (i: number): string | null => {
    const s = Array.isArray(doc.status) ? doc.status[i] : doc.status?.[String(i)];
    return typeof s === 'string' && s.length > 0 ? s : null;
  };

  // Indices that carry a value or a status.
  let indices: number[];
  if (Array.isArray(doc.value) || Array.isArray(doc.status)) {
    indices = Array.from({ length: total }, (_, i) => i);
  } else {
    const set = new Set<number>();
    for (const k of Object.keys(doc.value ?? {})) set.add(Number(k));
    for (const k of Object.keys(doc.status ?? {})) set.add(Number(k));
    indices = [...set].sort((a, b) => a - b);
  }

  // Row-major strides.
  const strides = new Array<number>(dims.length);
  let acc = 1;
  for (let i = dims.length - 1; i >= 0; i--) {
    strides[i] = acc;
    acc *= doc.size[i]!;
  }

  const rows: JsonStatRow[] = [];
  for (const idx of indices) {
    const value = valueAt(idx);
    const status = statusAt(idx);
    if (value === null && status === null) continue;
    const coords: Record<string, string> = {};
    let rest = idx;
    dims.forEach((d, i) => {
      const pos = Math.floor(rest / strides[i]!);
      rest -= pos * strides[i]!;
      coords[d] = categories[d]![pos]!;
    });
    rows.push({ coords, value, status });
  }
  return { label: doc.label ?? null, datasetUpdated: doc.updated ?? null, dims, size: doc.size, categories, categoryLabels, rows };
}

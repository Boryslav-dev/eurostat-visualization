import { describe, expect, it } from 'vitest';
import { csvColumn, marketsCsv } from '../src/csv.ts';
import type { Catalog } from '../src/context.ts';
import { parseDelimited } from '@atlas/connectors';

const cat = {
  snapshotId: 'snap-1',
  createdAt: '',
  countries: new Map([['ES', { code: 'ES', nameRu: 'Испания', nameOriginal: null, kind: 'country' as const }]]),
  nace: new Map([['I56', { code: 'I56', nameRu: 'Рестораны, кафе и бары', nameOriginal: null, parent: 'I', isAggregate: false }]]),
  coicop: [],
  regionGroups: [],
} satisfies Catalog;

const mv = (value: number | null) => ({ value, unit: 'percent' as const, quality: 'published' as const, flags: [], reason: null, period: '2024', provenance: null });

describe('markets CSV', () => {
  it('names columns as snake_case + unit', () => {
    expect(csvColumn('margin')).toBe('margin_percent');
    expect(csvColumn('netRate')).toBe('net_rate_percent');
    expect(csvColumn('turnover')).toBe('turnover_eur');
  });
  it('BOM, RFC 4180 quoting, empty cell for null, dot decimals, snapshot id', () => {
    const csv = marketsCsv([{ geo: 'ES', nace: 'I56', period: '2024', metrics: { margin: mv(10.26), netRate: mv(null) } }], ['margin', 'netRate'], cat);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"Рестораны, кафе и бары"');
    const [header, row] = parseDelimited(csv, ',') as [string[], string[]];
    expect(header).toEqual(['geo', 'geo_name', 'nace', 'nace_name', 'period', 'margin_percent', 'net_rate_percent', 'snapshot_id']);
    expect(row).toEqual(['ES', 'Испания', 'I56', 'Рестораны, кафе и бары', '2024', '10.26', '', 'snap-1']);
  });
  it('guards text cells against formula injection', () => {
    const evil = { ...cat, nace: new Map([['I56', { ...cat.nace.get('I56')!, nameRu: '=HYPERLINK("x")' }]]) };
    const csv = marketsCsv([{ geo: 'ES', nace: 'I56', period: '2024', metrics: { margin: mv(-1) } }], ['margin'], evil);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(',-1,');
  });
});

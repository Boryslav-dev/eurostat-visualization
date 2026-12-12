import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeJsonStat } from '../src/index.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/jsonstat/${f}`, import.meta.url), 'utf8'));

describe('decodeJsonStat', () => {
  it('decodes sparse value/status objects, emitting rows with a value or a status', () => {
    const r = decodeJsonStat(load('sparse.json'));
    expect(r.dims).toEqual(['geo', 'time']);
    expect(r.datasetUpdated).toBe('2026-01-01T00:00:00+0100');
    expect(r.rows).toEqual([
      { coords: { geo: 'ES', time: '2023' }, value: 1.5, status: null },
      { coords: { geo: 'PT', time: '2023' }, value: null, status: ':' },
      { coords: { geo: 'PT', time: '2024' }, value: 7, status: 'p' },
    ]);
  });
  it('decodes dense arrays in row-major order', () => {
    const r = decodeJsonStat(load('dense.json'));
    expect(r.rows).toHaveLength(5);
    expect(r.rows[2]).toEqual({ coords: { a: 'x', b: 'b0', c: 'c2' }, value: 2, status: 'e' });
    expect(r.rows[4]).toEqual({ coords: { a: 'x', b: 'b1', c: 'c2' }, value: 5, status: null });
  });
  it('decodes a real Eurostat response (sbs_ovw_act)', () => {
    const r = decodeJsonStat(load('sbs_ovw_act_es_pt_i56_2024.json'));
    const gor = r.rows.find((x) => x.coords.geo === 'ES' && x.coords.indic_sbs === 'GOR_PC');
    expect(gor?.value).toBe(10.26);
  });
});

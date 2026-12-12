import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseKeywordPlannerCsv, parsePlacesListCsv, parseTrendsCsv, toCsv } from '../src/index.ts';

const load = (f: string) => readFileSync(new URL(`../../../fixtures/csv/${f}`, import.meta.url), 'utf8');

describe('parseTrendsCsv', () => {
  it('parses terms × periods; <1 kept raw with null value (no substitution)', () => {
    const r = parseTrendsCsv(load('trends.csv'));
    expect(r.meta.terms).toEqual(['pizza', 'sushi']);
    expect(r.meta.geo).toBe('Spain');
    expect(r.meta.granularity).toBe('week');
    expect(r.rows).toHaveLength(4);
    const lt = r.rows.find((x) => x.term === 'pizza' && x.period === '2025-01-12')!;
    expect(lt).toMatchObject({ value: null, raw: '<1', flags: ['lt1'] });
  });
});

describe('parseKeywordPlannerCsv', () => {
  it('parses tab-separated export with monthly columns; empty month is null', () => {
    const r = parseKeywordPlannerCsv(load('keyword_planner.tsv'));
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ keyword: 'pizza madrid', avgMonthlySearches: 12100, competition: 'High', competitionIndex: 81 });
    expect(r.rows[1]!.monthly['2026-11']).toBeNull();
    expect(r.rows[1]!.monthly['2026-10']).toBe(2400);
  });
});

describe('parsePlacesListCsv', () => {
  it('parses user competitor list with coordinates', () => {
    const r = parsePlacesListCsv(load('places.csv'));
    expect(r.rows[0]).toMatchObject({ name: 'Pizzeria Uno', lat: 40.4168, lng: -3.7038, placeId: 'ChIJabc', rating: 4.5 });
    expect(r.rows[1]!.placeId).toBeNull();
  });
});

describe('toCsv', () => {
  it('escapes quotes/commas, empties nulls and neutralises formula injection in strings', () => {
    const out = toCsv(['a', 'b', 'c'], [['=cmd()', 1.5, null], ['x,"y"', -2, 'ok']]);
    expect(out).toBe('﻿a,b,c\r\n\'=cmd(),1.5,\r\n"x,""y""",-2,ok\r\n');
  });
});

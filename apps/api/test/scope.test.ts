import { describe, expect, it } from 'vitest';
import type { Catalog } from '../src/context.ts';
import { comparisonGeos, parseCompare, parsePeriod, regionalGroupFor } from '../src/scope.ts';
import { Problem } from '../src/problem.ts';

const codes = ['EU27_2020', 'ES', 'PT', 'NL', 'HU', 'AT', 'BE', 'DE', 'FR', 'IT', 'SE', 'DK', 'FI'];
const cat = { countries: new Map(codes.map((c) => [c, { code: c, nameRu: c, nameOriginal: null, kind: 'country' as const }])) } as unknown as Catalog;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as Problem).type;
  }
  return null;
};

describe('parseCompare', () => {
  it('trims, uppercases, dedupes and drops the EU aggregate', () => {
    expect(parseCompare(' pt,PT ,nl,EU27_2020', cat)).toEqual(['PT', 'NL']);
  });
  it('empty string means no compare countries; missing means defaults', () => {
    expect(parseCompare('', cat)).toEqual([]);
    expect(parseCompare(undefined, cat)).toEqual(['ES', 'PT', 'NL', 'HU']);
  });
  it('more than 6 → too_many_compare; unknown → unknown_code', () => {
    expect(code(() => parseCompare('PT,NL,HU,AT,BE,DE,FR,IT,SE,DK,FI', cat))).toBe('too_many_compare');
    expect(code(() => parseCompare('PT,XX', cat))).toBe('unknown_code');
    expect(code(() => parseCompare("PT,'; DROP", cat))).toBe('unknown_code');
  });
  it('comparison order: primary, compare, EU; primary inside compare is not repeated', () => {
    expect(comparisonGeos({ geo: 'ES', compare: ['PT', 'ES'] })).toEqual(['ES', 'PT', 'EU27_2020']);
  });
});

describe('regionalGroupFor', () => {
  it('maps NACE without its own regional group to the section parent, labelled', () => {
    expect(regionalGroupFor('S95')).toEqual({ group: 'R_S_X_S94', mappedFrom: 'S' });
    expect(regionalGroupFor('C10')).toEqual({ group: 'B-E', mappedFrom: 'C' });
    expect(regionalGroupFor('I')).toEqual({ group: 'I', mappedFrom: null });
    expect(regionalGroupFor('O84')).toEqual({ group: null, mappedFrom: null });
  });
  it('period allowlist: years, legacy avg and absolute ranges', () => {
    expect(parsePeriod('AVG')).toBe('avg');
    expect(parsePeriod('2021-2024')).toBe('2021-2024');
    expect(code(() => parsePeriod('2024-2021'))).toBe('unknown_period');
    expect(code(() => parsePeriod("2021-2024'; drop"))).toBe('unknown_period');
    expect(code(() => parsePeriod('2019'))).toBe('unknown_period');
  });
});

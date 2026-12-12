import { describe, expect, it } from 'vitest';
import { clipToEurope } from '../src/index.ts';

describe('clipToEurope', () => {
  it('drops overseas polygons and keeps the European part of a MultiPolygon', () => {
    const square = (x: number, y: number) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]];
    const fr = { type: 'MultiPolygon' as const, coordinates: [square(2, 46), square(-53, 4), square(55, -21)] };
    const clipped = clipToEurope(fr)!;
    expect(clipped.type).toBe('MultiPolygon');
    expect((clipped.coordinates as unknown[]).length).toBe(1);
    expect(clipToEurope({ type: 'Polygon', coordinates: square(-53, 4) })).toBeNull();
  });
});

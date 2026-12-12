import { describe, expect, it } from 'vitest';
import { SCORE_COMPONENTS, computeIndex, percentileRank, type ScoreKey } from '../src/index.ts';

const defaultWeights = Object.fromEntries(SCORE_COMPONENTS.map((c) => [c.key, c.weight])) as Record<ScoreKey, number>;
const zeroWeights = Object.fromEntries(SCORE_COMPONENTS.map((c) => [c.key, 0])) as Record<ScoreKey, number>;
const peers5 = [1, 2, 3, 4, 5];

describe('percentileRank', () => {
  it('middle of five distinct values is 50', () => {
    expect(percentileRank(3, peers5)).toBe(50);
    expect(percentileRank(1, peers5)).toBe(0);
    expect(percentileRank(5, peers5)).toBe(100);
  });
  it('ties share the same mid rank', () => {
    expect(percentileRank(2, [2, 2, 2, 2])).toBe(50);
  });
});

describe('computeIndex', () => {
  it('uses all components with ≥4 peers and returns a weighted mean', () => {
    const components = Object.fromEntries(SCORE_COMPONENTS.map((c) => [c.key, 3])) as Record<ScoreKey, number>;
    const peers = Object.fromEntries(SCORE_COMPONENTS.map((c) => [c.key, peers5])) as Record<ScoreKey, number[]>;
    const r = computeIndex({ components, peers, weights: defaultWeights, minCoveragePct: 75 });
    expect(r.coverage).toBe(100);
    expect(r.score).toBe(50);
    expect(r.methodologyVersion).toBe('atlas-index-v1');
    expect(r.breakdown).toHaveLength(7);
  });
  it('lower-direction density is inverted', () => {
    const r = computeIndex({
      components: { density: 5 },
      peers: { density: peers5 },
      weights: { ...zeroWeights, density: 10 },
      minCoveragePct: 75,
    });
    expect(r.breakdown.find((b) => b.key === 'density')!.percentile).toBe(0);
    expect(r.score).toBe(0);
  });
  it('component with only 3 peers is unused with reason missing', () => {
    const r = computeIndex({
      components: { margin: 3, realGrowth: 3 },
      peers: { margin: [1, 3, 5], realGrowth: peers5 },
      weights: { ...zeroWeights, margin: 20, realGrowth: 25 },
      minCoveragePct: 50,
    });
    const m = r.breakdown.find((b) => b.key === 'margin')!;
    expect(m.used).toBe(false);
    expect(m.reason).toBe('missing');
    expect(r.coverage).toBeCloseTo((25 / 45) * 100, 10);
    expect(r.score).toBe(50);
  });
  it('coverage below threshold gives null score', () => {
    const r = computeIndex({
      components: { realGrowth: 3, margin: 3, s3: null },
      peers: { realGrowth: peers5, margin: peers5 },
      weights: { ...zeroWeights, realGrowth: 25, margin: 10, s3: 15 },
      minCoveragePct: 75,
    });
    expect(r.coverage).toBe(70);
    expect(r.score).toBeNull();
  });
  it('all-zero weights → no result', () => {
    const r = computeIndex({ components: { margin: 3 }, peers: { margin: peers5 }, weights: zeroWeights, minCoveragePct: 75 });
    expect(r.score).toBeNull();
    expect(r.coverage).toBe(0);
  });
});

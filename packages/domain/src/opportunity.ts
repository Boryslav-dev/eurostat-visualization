import { INDEX_METHODOLOGY_VERSION, MIN_INDEX_PEERS_PER_METRIC, SCORE_COMPONENTS, type ScoreKey } from './constants.ts';
import type { Num, ReasonCode } from './types.ts';

/** Spec §5: 100 × (count(x<v) + (count(x=v) − 1)/2) / (n − 1), clamped to [0,100]. `peers` includes v. */
export function percentileRank(v: number, peers: readonly number[]): number {
  const n = peers.length;
  if (n <= 1) return 50;
  let lt = 0;
  let eq = 0;
  for (const x of peers) {
    if (x < v) lt++;
    else if (x === v) eq++;
  }
  const p = (100 * (lt + (Math.max(eq, 1) - 1) / 2)) / (n - 1);
  return Math.min(100, Math.max(0, p));
}

export interface IndexInput {
  components: Partial<Record<ScoreKey, Num>>;
  peers: Partial<Record<ScoreKey, number[]>>;
  weights: Record<ScoreKey, number>;
  minCoveragePct: number;
}

export interface IndexBreakdown {
  key: ScoreKey;
  value: Num;
  percentile: Num;
  weight: number;
  peers: number;
  used: boolean;
  reason: ReasonCode | null;
}

export interface IndexResult {
  score: Num;
  coverage: number;
  breakdown: IndexBreakdown[];
  methodologyVersion: typeof INDEX_METHODOLOGY_VERSION;
}

export function computeIndex(input: IndexInput): IndexResult {
  let totalWeight = 0;
  let usedWeight = 0;
  let weighted = 0;
  const breakdown: IndexBreakdown[] = SCORE_COMPONENTS.map(({ key, direction }) => {
    const weight = Math.max(0, input.weights[key] ?? 0);
    totalWeight += weight;
    const value = input.components[key] ?? null;
    const peers = input.peers[key] ?? [];
    if (value === null || !Number.isFinite(value)) {
      return { key, value: null, percentile: null, weight, peers: peers.length, used: false, reason: 'missing' };
    }
    if (peers.length < MIN_INDEX_PEERS_PER_METRIC) {
      return { key, value, percentile: null, weight, peers: peers.length, used: false, reason: 'missing' };
    }
    const p = percentileRank(value, peers);
    const percentile = direction === 'lower' ? 100 - p : p;
    if (weight > 0) {
      usedWeight += weight;
      weighted += weight * percentile;
    }
    return { key, value, percentile, weight, peers: peers.length, used: weight > 0, reason: null };
  });
  if (totalWeight === 0) return { score: null, coverage: 0, breakdown, methodologyVersion: INDEX_METHODOLOGY_VERSION };
  const coverage = (100 * usedWeight) / totalWeight;
  const score = usedWeight > 0 && coverage >= input.minCoveragePct ? weighted / usedWeight : null;
  return { score, coverage, breakdown, methodologyVersion: INDEX_METHODOLOGY_VERSION };
}

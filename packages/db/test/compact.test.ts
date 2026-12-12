import { describe, expect, it } from 'vitest';
import { compactSources } from '../src/index.ts';

describe('compactSources', () => {
  it('groups columns by source/dataset and keeps n/period side maps', () => {
    expect(
      compactSources({
        margin: { source: 'eurostat', dataset: 'sbs_ovw_act' },
        turnover_eur: { source: 'eurostat', dataset: 'sbs_ovw_act' },
        s3: { source: 'legacy-atlas-3.0', dataset: 'bd_9bd_sz_cl_r2', n: 3 },
        business_barrier: { source: 'legacy-atlas-3.0', dataset: 'eibis', period: '2026' },
      }),
    ).toEqual({
      'eurostat/sbs_ovw_act': ['margin', 'turnover_eur'],
      'legacy-atlas-3.0/bd_9bd_sz_cl_r2': ['s3'],
      'legacy-atlas-3.0/eibis': ['business_barrier'],
      _n: { s3: 3 },
      _period: { business_barrier: '2026' },
    });
  });
});

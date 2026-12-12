import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LegacyFormatError, extractLegacyDataset } from '../src/index.ts';

const html = readFileSync(new URL('../../../fixtures/legacy/mini.html', import.meta.url), 'utf8');

describe('extractLegacyDataset', () => {
  it('reads only script#dataset[type=application/json], ignoring decoys', () => {
    const r = extractLegacyDataset(html);
    expect(r.json.countries.ES).toBe('Испания');
    expect(r.json.countries.XX).toBeUndefined();
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(extractLegacyDataset(html).sha256).toBe(r.sha256);
    expect(r.bytes).toBeGreaterThan(100);
  });
  it('throws LegacyFormatError when the block is missing', () => {
    expect(() => extractLegacyDataset('<html><script>1</script></html>')).toThrow(LegacyFormatError);
  });
  it('throws LegacyFormatError when required keys are absent', () => {
    expect(() => extractLegacyDataset('<script id="dataset" type="application/json">{"countries":{}}</script>')).toThrow(/missing keys/);
  });
});
